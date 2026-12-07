import { rerInvocation } from '../shared.mjs';
import { randomUUID } from 'node:crypto';
import { ApiError, identifier } from './api.mjs';
import { refusalView, serverSaid } from './refusal.mjs';
import { paired } from './local-commands.mjs';
import { runChild, signalCode } from './run-child.mjs';
import { renewalRefusal } from './run-renewal.mjs';

// A grant id names its provider: the Business's GitHub grants start with `github-`; every other grant is Cloudflare's.
const routes = { cloudflare: '/api/business/executors/cloudflare-token', github: '/api/business/executors/github-token' };
const providers = { cloudflare: 'Cloudflare', github: 'GitHub' };
// rer waits this long for the Business to answer the exchange, then gives up.
const exchangeSeconds = 30;
const kindOf = grant => grant.startsWith('github-') ? 'github' : 'cloudflare';
// A Cloudflare child lasts at most 15 minutes; a GitHub installation token at most an hour (GitHub's own fixed lifetime,
// timed from GitHub's clock, so a minute of skew is allowed).
const longest = { cloudflare: 900_000, github: 3_660_000 };
const usage = `Usage: ${rerInvocation()} business run --grant G -- <command> [args...]\n`;
const refused = 'Business command refused or its credential exchange failed. Check pairing, selected account, deploy action, grant and Cloudflare consent in Business.';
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
 return [(gap ? `Not started: ${gap}${/[.!?…]$/.test(gap) ? '' : '.'}` : refused) + serverSaid(reason), pending && 'The grant stays pending; nothing was issued.',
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
function logExpiry(lease) {
 const deadline = leaseDeadline(lease), expiry = new Date(deadline).toISOString(), minutes = Math.ceil((deadline - Date.now()) / 60000);
 process.stderr.write(`Cloud credential expiry: ${expiry} (${minutes} ${minutes === 1 ? 'minute' : 'minutes'} remaining).\n`);
}
const exchangeRefusal = error => refusalLine(error instanceof ApiError ? error.detail ?? { reason: error.reason } : undefined);

async function leased({ api, state, credential, grant, kind, command, signal }) {
 // Every credential this run was handed. Business never replays one; a replay is refused before any use.
 let current, previous;
 const issued = new Set();
 // Every request gets a preselected cleanup id, even when Business cannot deliver its response.
 const exchange = async exchangeSignal => {
  exchangeSignal.throwIfAborted();
  const id = randomUUID(), attempt = current = { id };
  process.stderr.write(`Waiting for Business to issue the ${providers[kind]} key (up to ${exchangeSeconds} s)…\n`);
  const lease = attempt.lease = await api.post(routes[kind], {grant_id: grant, lease_id: id}, {quiet: true, signal: exchangeSignal, timeout: exchangeSeconds * 1000, detail: exchangeGap});
  exchangeSignal.throwIfAborted();
  if (!validLease(lease, state, grant, id, kind) || lease.credential === credential) throw Error('invalid credential exchange');
  if (issued.has(lease.credential)) throw Object.assign(Error('the credential was reused'), { reused: true });
  issued.add(lease.credential);
  return { ...lease, kind };
 };
 const release = attempt => attempt.cleanup ??= cleanup(api, attempt.id, kind).then(({ status, reason }) => {
  const { id, lease } = attempt, deadline = leaseDeadline(lease);
  const expiry = Number.isFinite(deadline) ? new Date(deadline).toISOString() : `the server-enforced expiry (at most ${kind === 'github' ? 'an hour' : '15 minutes'})`;
  process.stderr.write(`Cloud credential cleanup: ${status}. Lease ${id}.${serverSaid(reason)}${status === 'unconfirmed' ? ` Credential expiry: ${expiry}. Retry: ${rerInvocation()} business cleanup ${id}${kind === 'github' ? ' --github' : ''}.` : ''}\n`);
  return status;
 });
 // runChild offers renewal only to a recognized rer deploy. The child waits at a safe point until this returns a lease.
 const renew = async (record, { signal: childSignal, atCheckpoint }) => {
  const renewalSignal = AbortSignal.any([signal, childSignal]), old = current;
  const decline = reason => {
   process.stderr.write(`The deploy was not continued: ${reason}. Run the same command again to resume.${renewalSignal.aborted ? '' : ' Caller exit status: 1.'}\n`);
   throw Error(reason);
  };
  if (renewalSignal.aborted) decline('it was stopped');
  const reason = renewalRefusal(record, old.lease, previous);
  if (reason) decline(reason);
  atCheckpoint();
  const status = await release(old);
  if (renewalSignal.aborted) decline('it was stopped');
  if (!['revoked', 'expired'].includes(status)) decline('the cleanup of its credential is unconfirmed');
  if (status === 'expired' && Date.now() < leaseDeadline(old.lease)) decline('the reported expiry precedes its credential deadline');
  const { confirmed, total, applied } = record;
  process.stderr.write(`Deploy paused at a safe point: ${confirmed} of ${total} migrations confirmed, ${applied} by that run. Continuing it under a fresh credential from grant ${grant}.\n`);
  try {
   const lease = await exchange(renewalSignal);
   if (lease.account_id !== record.target.accountId) throw Object.assign(Error('another account'), { otherAccount: true });
   logExpiry(lease);
   previous = record;
   return lease;
  } catch (error) {
   if (!renewalSignal.aborted) process.stderr.write(error.otherAccount
    ? 'Not continued: the fresh credential is for another Cloudflare account than the paused deploy. Nothing ran under it.\n'
    : error.reused ? 'Not continued: Business returned a credential this run was already given. Nothing ran under it.\n' : exchangeRefusal(error));
   process.stderr.write(`The deploy stays paused at its safe point (${confirmed} of ${total} migrations confirmed). Run the same command again to continue it.\n`);
   throw error;
  }
 };
 try {
  const lease = await exchange(signal);
  logExpiry(lease);
  const result = await runChild(command, lease, {signal, source: {...process.env, RER_BUSINESS_GRANT: grant}, renew: kind === 'cloudflare' ? renew : undefined});
  if (result.credentialExpired) process.stderr.write(`Command stopped because the credential expired; run it again to resume. Caller exit status: ${result.code}${result.signal ? ` (${result.signal})` : ''}.\n`);
  return result;
 } catch (error) {
  if (!signal.aborted) process.stderr.write(exchangeRefusal(error));
  else if (!current?.lease) process.stderr.write(`Stopped by ${signal.reason.signal} before the credential arrived; nothing ran.\n`);
  return { code: signal.aborted ? signalCode(signal.reason.signal) : 1 };
 } finally {
  if (current) await release(current);
 }
}
export async function grantCommand(args) {
 if (args[0] !== '--grant' || !args[1] || args[2] !== '--' || !args[3]) { process.stderr.write(usage); return 2; }
 try { identifier(args[1]); } catch { process.stderr.write(usage); return 2; }
 const {state, credential, api} = await paired(), kind = kindOf(args[1]);
 const stop = new AbortController(), handlers = new Map();
 for (const signal of ['SIGINT','SIGTERM','SIGHUP']) {
  const handler = () => { if (!stop.signal.aborted) stop.abort({signal}); };
  handlers.set(signal, handler); process.on(signal, handler);
 }
 let code, exitSignal;
 try {
  ({ code, signal: exitSignal } = await leased({ api, state, credential, grant: args[1], kind, command: args.slice(3), signal: stop.signal }));
 } finally {
  for (const [signal, handler] of handlers) process.removeListener(signal, handler);
 }
 // Keep the child's exit status even if cleanup is unconfirmed; cleanup has its own explicit status above.
 exitSignal ??= stop.signal.reason?.signal;
 if (exitSignal && process.platform !== 'win32') { process.kill(process.pid, exitSignal); await new Promise(resolve => setImmediate(resolve)); }
 return code;
}
