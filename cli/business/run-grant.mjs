import { rerInvocation } from '../shared.mjs';
import { randomUUID } from 'node:crypto';
import { ApiError, identifier } from './api.mjs';
import { refusalView, serverSaid } from './refusal.mjs';
import { paired } from './local-commands.mjs';
import { runChild, signalCode } from './run-child.mjs';
import { reconcile, unconfirmed } from './errors.mjs';

// A grant id names its provider: the Business's GitHub grants start with `github-`; every other grant is Cloudflare's.
const routes = { cloudflare: '/api/business/executors/cloudflare-token', github: '/api/business/executors/github-token' };
const providers = { cloudflare: 'Cloudflare', github: 'GitHub' };
// rer waits this long for the Business to answer the exchange, then gives up.
const exchangeSeconds = 30;
const kindOf = grant => grant.startsWith('github-') ? 'github' : 'cloudflare';
// A Cloudflare child lasts at most a day; a GitHub installation token at most an hour (GitHub's own fixed lifetime).
// Each is timed from the provider's or Business's clock, so a minute of skew is allowed.
const longest = { cloudflare: 86_460_000, github: 3_660_000 };
// rer says it can hold a day-long Cloudflare key. A Business that does not know the header ignores it and keeps its
// shorter lease, and one that does know it gives a client that omits it a short lease.
const dayLease = { 'Rer-Cloudflare-Lease-Max-Seconds': '86400' };
const usage = `Usage: ${rerInvocation()} business run --grant G -- <command> [args...]\n`;
const refused = 'Command did not start. The credential exchange failed or was refused. Check pairing, selected account, deploy action, grant and provider consent in Business.';
// The lease's own expiry is the key's true expiry: any shorter life is taken as given, and the child stops at it.
const leaseDeadline = lease => typeof lease?.credential_expires_at === 'string' ? Date.parse(lease.credential_expires_at) : NaN;
// Read only safe prose, the pending flag and the catalogue's two counts.
function exchangeGap(body) {
 const view = refusalView(body, 2000), gap = view.line(body.gap);
 const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
 const rows = count(body.catalogue?.rows), workers = count(body.catalogue?.workers_rows);
 return { gap, reason: refusalView({ ...body, gap: undefined }, 500).sentence, pending: body.state === 'pending',
  catalogue: rows === null || workers === null ? null : { rows, workers } };
}
function refusalLine({ gap, reason, pending, catalogue } = {}) {
 return [(gap ? `Not started: ${gap}${/[.!?…]$/.test(gap) ? '' : '.'}` : refused) + serverSaid(reason), pending && 'The grant stays pending.',
  catalogue && `catalogue: ${catalogue.rows} rows, ${catalogue.workers} mention Workers (see the audit row cloudflare.token.catalogue)`]
  .filter(Boolean).join(' ') + '\n';
}
function validLease(value, state, grant, id, kind) {
 const scope = kind === 'github' ? typeof value?.org === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(value.org) && Array.isArray(value.repositories) && value.repositories.length > 0
  && value.repositories.every(name => typeof name === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(name))
  : typeof value?.account_id === 'string' && /^[a-f0-9]{32}$/.test(value.account_id);
 const deadline = leaseDeadline(value), now = Date.now();
 return value?.lease_id === id && value.grant_id === grant && value.business_id === state.businessId && value.executor_id === state.executorId
  && scope && typeof value.credential === 'string' && value.credential.length >= 16 && value.credential.length <= 4096
  && !/[\s\x00-\x1f\x7f]/.test(value.credential) && value.cleanup_status === 'active' && value.provider_credential_revoked === false
  && deadline > now && deadline <= now + longest[kind];
}
async function cleanup(api, id, kind) {
 try {
  const value = await api.post(`${routes[kind]}/${id}/revoke`, {}, { quiet: true, timeout: 15000 });
  if (value?.lease_id === id && ['revoked', 'expired'].includes(value.cleanup_status)
   && (value.cleanup_status !== 'revoked' || value.provider_credential_revoked === true)) return { status: value.cleanup_status };
 } catch (error) { return { status: 'unconfirmed', reason: error instanceof ApiError ? error.reason : null }; }
 return { status: 'unconfirmed' };
}
export async function cleanupCommand(args) {
 const flags = args.slice(1);
 if (args.length < 1 || args.length > 3 || flags.some(flag => !['--status', '--github'].includes(flag)) || new Set(flags).size !== flags.length || !/^[a-f0-9-]{36}$/.test(args[0])) {
  process.stderr.write(`Usage: ${rerInvocation()} business cleanup LEASE [--github] [--status]\n`); return 2;
 }
 const {api} = await paired(), id = args[0];
 const kind = flags.includes('--github') ? 'github' : 'cloudflare', statusOnly = flags.includes('--status');
 try {
  const value = statusOnly ? await api.request('GET', `${routes[kind]}/${id}`, undefined, { quiet: true }) : null;
  const { status, reason } = statusOnly ? { status: value?.lease_id === id && ['issuing','active','revoked','unconfirmed','expired'].includes(value.cleanup_status) ? value.cleanup_status : 'unconfirmed' } : await cleanup(api, id, kind);
  process.stderr.write(`Cloud credential cleanup: ${status}. Lease ${id}.${serverSaid(reason)}\n`);
  return ['revoked','expired'].includes(status) ? 0 : 1;
 } catch (error) { process.stderr.write(`Cloud credential cleanup: unconfirmed. Lease ${id}.${serverSaid(error instanceof ApiError ? error.reason : null)}\n`); return 1; }
}
export async function grantCommand(args) {
 if (args[0] !== '--grant' || !args[1] || args[2] !== '--' || !args[3]) { process.stderr.write(usage); return 2; }
 try { identifier(args[1]); } catch { process.stderr.write(usage); return 2; }
 const {state, credential, api} = await paired(), id = randomUUID(), kind = kindOf(args[1]);
 const stop = new AbortController(), handlers = new Map();
 for (const signal of ['SIGINT','SIGTERM','SIGHUP']) {
  const handler = () => { if (!stop.signal.aborted) stop.abort({signal}); };
  handlers.set(signal, handler); process.on(signal, handler);
 }
 let expiry, code = 1, exitSignal;
 try {
  // No automatic retry: a lost response may already have minted a child. Cleanup uses the preselected lease id.
  process.stderr.write(`Waiting for Business to issue the ${providers[kind]} key (up to ${exchangeSeconds} s). Requested lease ID ${id}.\n`);
  const lease = await api.post(routes[kind], {grant_id: args[1], lease_id: id}, {quiet: true, ...(kind === 'cloudflare' ? { headers: dayLease } : {}), signal: stop.signal, timeout: exchangeSeconds * 1000, detail: exchangeGap});
  if (!validLease(lease, state, args[1], id, kind) || lease.credential === credential) throw unconfirmed('Invalid credential exchange.');
  expiry = new Date(lease.credential_expires_at).toISOString();
  const minutes = Math.ceil((Date.parse(expiry) - Date.now()) / 60000);
  process.stderr.write(`Cloud credential expiry: ${expiry} (${minutes} ${minutes === 1 ? 'minute' : 'minutes'} remaining).\n`);
  const result = await runChild(args.slice(3), {...lease, kind}, {signal: stop.signal, source: {...process.env, RER_BUSINESS_GRANT: args[1]}});
  code = result.code; exitSignal = result.signal;
  if (result.started) process.stderr.write(exitSignal ? `Command terminated by ${exitSignal} (status ${code}).\n` : `Command exited with status ${code}.\n`);
  else if (!result.spawnError) process.stderr.write(result.credentialExpired ? 'Command did not start.\n' : `Command did not start. Stopped by ${exitSignal}.\n`);
  if (result.credentialExpired) process.stderr.write('The credential expired. Check the command’s effects separately from credential cleanup.\n');
 } catch (error) {
  code = stop.signal.aborted ? signalCode(stop.signal.reason.signal) : 1;
  if (expiry) process.stderr.write('Command outcome unknown.\n');
  else if (stop.signal.aborted) process.stderr.write(`Stopped by ${stop.signal.reason.signal} during credential exchange. Command did not start.\n`);
  else if (error.outcomeUnknown) process.stderr.write(`Command did not start. Credential issuance was not confirmed. ${reconcile}${serverSaid(error.reason)}\n`);
  else process.stderr.write(refusalLine(error instanceof ApiError ? error.detail ?? { reason: error.reason } : undefined));
 } finally {
  const { status, reason } = await cleanup(api, id, kind);
  process.stderr.write(`Cloud credential cleanup: ${status}. Lease ${id}.${serverSaid(reason)}${status === 'unconfirmed' ? ` Credential expiry: ${expiry ?? 'unknown'}. Check status with ${rerInvocation()} business cleanup ${id}${kind === 'github' ? ' --github' : ''} --status.` : ''}\n`);
  for (const [signal, handler] of handlers) process.removeListener(signal, handler);
 }
 // Keep the child's exit status even if cleanup is unconfirmed; cleanup has its own explicit status above.
 exitSignal ??= stop.signal.reason?.signal;
 if (exitSignal && process.platform !== 'win32') { process.kill(process.pid, exitSignal); await new Promise(resolve => setImmediate(resolve)); }
 return code;
}
