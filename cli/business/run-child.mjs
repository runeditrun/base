import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { basename } from 'node:path';
import { pinnedNpx } from './pinned-npx.mjs';
import { renewalLauncher } from './renewal-launcher.mjs';
import { renewalChannel } from './renewal-channel.mjs';
import { scopeCheckoutJobs } from './checkout-jobs.mjs';
import { commandMask, deviceCredentialValues } from './run-mask.mjs';
import { renewalExpiry } from '../renewal-contract.mjs';

export const signalCode = signal => 128 + (constants.signals[signal] ?? 1);
/** The command sees only its grant's credential: every ambient Cloudflare or GitHub credential variable is removed, then a
 * Cloudflare lease sets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, and a GitHub lease (`kind: 'github'`) GH_TOKEN and
 * GITHUB_TOKEN, which gh and GitHub's own tools read. An outer run's renewal folder never reaches it either. */
export function childEnvironment(source, lease) {
 const env = Object.fromEntries(Object.entries(source).filter(([key]) =>
  !/^(?:CLOUDFLARE_|CF_|MANAGED_CLOUDFLARE_|GH_|GITHUB_TOKEN$|GITHUB_PAT|GH_ENTERPRISE_TOKEN$|GITHUB_ENTERPRISE_TOKEN$)/i.test(key)
  && !['RER_CREDENTIAL_RENEWAL', renewalExpiry, 'NODE_CHANNEL_FD', 'NODE_CHANNEL_SERIALIZATION_MODE'].includes(key)));
 return lease.kind === 'github' ? { ...env, GH_TOKEN: lease.credential, GITHUB_TOKEN: lease.credential }
  : { ...env, CLOUDFLARE_API_TOKEN: lease.credential, CLOUDFLARE_ACCOUNT_ID: lease.account_id };
}
/** Own one process group from spawn to exit. Only a verified deploy has a private
 * renewal channel. Its current server expiry remains armed during normal work. */
export async function runChild(command, lease, { signal, source = process.env, output = process.stdout, errors = process.stderr, renew } = {}) {
 const values = [lease.credential, lease.account_id, ...deviceCredentialValues()], stdout = commandMask(values, output), stderr = commandMask(values, errors);
 const lifetime = new AbortController();
 let child, closeChannel, escalation, expiry, stopped, credentialExpired = false;
 let deadline = Date.parse(lease.credential_expires_at);
 const sendSignal = sig => {
  try { if (process.platform === 'win32') child.kill(sig); else process.kill(-child.pid, sig); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
 };
 const stop = reason => {
  stopped ??= reason;
  lifetime.abort({ signal: reason });
  if (!child?.pid) return;
  sendSignal(reason);
  escalation ??= setTimeout(() => sendSignal('SIGKILL'), 3000);
 };
 const interrupt = () => stop(signal.reason?.signal ?? 'SIGTERM');
 const expire = () => { if (!stopped) credentialExpired = true; stop('SIGTERM'); };
 const setDeadline = time => {
  deadline = time;
  clearTimeout(expiry);
  expiry = setTimeout(expire, Math.max(1, time - Date.now()));
 };
 const checkDeadline = () => {
  lifetime.signal.throwIfAborted();
  if (!Number.isFinite(deadline) || Date.now() >= deadline) { expire(); lifetime.signal.throwIfAborted(); }
 };
 const stoppedBeforeSpawn = () => {
  if (signal?.aborted) return { code: signalCode(signal.reason?.signal ?? 'SIGTERM'), signal: signal.reason?.signal };
  if (Date.now() >= deadline) return { code: signalCode('SIGTERM'), signal: 'SIGTERM', credentialExpired: true };
 };
 try {
  let stoppedEarly = stoppedBeforeSpawn();
  if (stoppedEarly) return stoppedEarly;
  const env = childEnvironment(source, lease);
  const pinned = await pinnedNpx(command, env);
  const direct = renew && lease.kind !== 'github' && await renewalLauncher(command, pinned, env);
  // Preserve the launch channel and cache used by rer's follow-up commands.
  if (pinned?.cache) Object.assign(env, { npm_config_cache: pinned.cache, npm_command: 'exec', npm_lifecycle_event: 'npx' });
  const args = pinned?.args ?? (basename(command[0]) === 'rer' ? command.slice(1) : undefined);
  if (args && lease.kind !== 'github') await scopeCheckoutJobs(args, env);
  command = direct || pinned?.command || command;
  const stdio = ['inherit', 'pipe', 'pipe'];
  if (direct) {
   env[renewalExpiry] = lease.credential_expires_at;
   stdio.push('ipc');
  }
  stoppedEarly = stoppedBeforeSpawn();
  if (stoppedEarly) return stoppedEarly;
  child = spawn(command[0], command.slice(1), { env,
   stdio, shell: false, detached: process.platform !== 'win32' });
  child.stdout.on('data', stdout.write); child.stderr.on('data', stderr.write);
  child.once('exit', () => lifetime.abort());
  if (direct) closeChannel = renewalChannel(child, renew, { signal: lifetime.signal, checkDeadline, setDeadline, stop,
   mask(value) { stdout.add(value); stderr.add(value); } });
  signal?.addEventListener('abort', interrupt, { once: true });
  if (signal?.aborted) interrupt();
  setDeadline(deadline);
  const result = await new Promise(resolve => {
   let spawnError;
   child.on('error', error => { spawnError = error; });
   child.on('close', (code, exitSignal) => resolve(spawnError ? { code: spawnError.code === 'ENOENT' ? 127 : 126, spawnError: spawnError.code }
    : { code: code ?? signalCode(exitSignal ?? stopped ?? 'SIGTERM'), signal: exitSignal }));
  });
  if (result.spawnError) errors.write(`Command could not start (${String(result.spawnError).replace(/[^A-Z0-9_]/g, '')}).\n`);
  return { ...result, credentialExpired };
 } finally {
  clearTimeout(expiry); clearTimeout(escalation); signal?.removeEventListener('abort', interrupt);
  // The leader can exit before a descendant that ignored the forwarded signal
  // and closed its pipes. Finish stopping that process group before cleanup.
  if (stopped && child?.pid && process.platform !== 'win32') sendSignal('SIGKILL');
  lifetime.abort();
  await closeChannel?.();
  stdout.end(); stderr.end();
 }
}
