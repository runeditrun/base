import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { basename } from 'node:path';
import { pinnedNpx } from './pinned-npx.mjs';
import { scopeCheckoutJobs } from './checkout-jobs.mjs';
import { commandMask, deviceCredentialValues } from './run-mask.mjs';

export const signalCode = signal => 128 + (constants.signals[signal] ?? 1);
/** The command sees only its grant's credential: every ambient Cloudflare or GitHub credential variable is removed, then a
 * Cloudflare lease sets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, and a GitHub lease (`kind: 'github'`) GH_TOKEN and
 * GITHUB_TOKEN, which gh and GitHub's own tools read. */
export function childEnvironment(source, lease) {
 const env = Object.fromEntries(Object.entries(source).filter(([key]) =>
  !/^(?:CLOUDFLARE_|CF_|MANAGED_CLOUDFLARE_|GH_|GITHUB_TOKEN$|GITHUB_PAT|GH_ENTERPRISE_TOKEN$|GITHUB_ENTERPRISE_TOKEN$)/i.test(key)
  && !['NODE_CHANNEL_FD', 'NODE_CHANNEL_SERIALIZATION_MODE'].includes(key)));
 return lease.kind === 'github' ? { ...env, GH_TOKEN: lease.credential, GITHUB_TOKEN: lease.credential }
  : { ...env, CLOUDFLARE_API_TOKEN: lease.credential, CLOUDFLARE_ACCOUNT_ID: lease.account_id };
}
/** Own one process group from spawn to exit. The lease's server expiry stays armed for the whole run. */
export async function runChild(command, lease, { signal, source = process.env, output = process.stdout, errors = process.stderr } = {}) {
 const values = [lease.credential, lease.account_id, ...deviceCredentialValues()], stdout = commandMask(values, output), stderr = commandMask(values, errors);
 let child, escalation, expiry, stopped, credentialExpired = false;
 const deadline = Date.parse(lease.credential_expires_at);
 const sendSignal = sig => {
  try { if (process.platform === 'win32') child.kill(sig); else process.kill(-child.pid, sig); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
 };
 const stop = reason => {
  stopped ??= reason;
  if (!child?.pid) return;
  sendSignal(reason);
  escalation ??= setTimeout(() => sendSignal('SIGKILL'), 3000);
 };
 const interrupt = () => stop(signal.reason?.signal ?? 'SIGTERM');
 const expire = () => { if (!stopped) credentialExpired = true; stop('SIGTERM'); };
 const stoppedBeforeSpawn = () => {
  if (signal?.aborted) return { code: signalCode(signal.reason?.signal ?? 'SIGTERM'), signal: signal.reason?.signal };
  if (Date.now() >= deadline) return { code: signalCode('SIGTERM'), signal: 'SIGTERM', credentialExpired: true };
 };
 try {
  let stoppedEarly = stoppedBeforeSpawn();
  if (stoppedEarly) return stoppedEarly;
  const env = childEnvironment(source, lease);
  const pinned = await pinnedNpx(command, env);
  // Preserve the launch channel and cache used by rer's follow-up commands.
  if (pinned?.cache) Object.assign(env, { npm_config_cache: pinned.cache, npm_command: 'exec', npm_lifecycle_event: 'npx' });
  const args = pinned?.args ?? (basename(command[0]) === 'rer' ? command.slice(1) : undefined);
  if (args && lease.kind !== 'github') await scopeCheckoutJobs(args, env);
  command = pinned?.command || command;
  stoppedEarly = stoppedBeforeSpawn();
  if (stoppedEarly) return stoppedEarly;
  child = spawn(command[0], command.slice(1), { env,
   stdio: ['inherit', 'pipe', 'pipe'], shell: false, detached: process.platform !== 'win32' });
  child.stdout.on('data', stdout.write); child.stderr.on('data', stderr.write);
  signal?.addEventListener('abort', interrupt, { once: true });
  if (signal?.aborted) interrupt();
  expiry = setTimeout(expire, Math.max(1, deadline - Date.now()));
  const result = await new Promise(resolve => {
   let spawnError;
   child.on('error', error => { spawnError = error; });
   child.on('close', (code, exitSignal) => resolve(spawnError ? { code: spawnError.code === 'ENOENT' ? 127 : 126, spawnError: spawnError.code }
    : { started: true, code: code ?? signalCode(exitSignal ?? stopped ?? 'SIGTERM'), signal: exitSignal }));
  });
  if (result.spawnError) errors.write(`Command could not start (${String(result.spawnError).replace(/[^A-Z0-9_]/g, '')}).\n`);
  return { ...result, credentialExpired };
 } finally {
  clearTimeout(expiry); clearTimeout(escalation); signal?.removeEventListener('abort', interrupt);
  // The leader can exit before a descendant that ignored the forwarded signal
  // and closed its pipes. Finish stopping that process group before cleanup.
  if (stopped && child?.pid && process.platform !== 'win32') sendSignal('SIGKILL');
  stdout.end(); stderr.end();
 }
}
