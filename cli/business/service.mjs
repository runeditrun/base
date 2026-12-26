import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, rename, unlink, realpath, stat, lstat, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { stateDirectory } from './state.mjs';
import { credentialDirectory } from './credential-file.mjs';
import { localCause, redact } from './errors.mjs';
import { pause } from './api.mjs';

const legacyLabel = 'com.runeditrun.business', legacyUnit = 'rer-business.service';
const digest = text => createHash('sha256').update(text).digest('hex');
const xml = value => String(value).replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]);
const unitValue = value => `"${String(value).replace(/[%\\"\n\r\t]/g, char => ({ '%': '%%', '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[char])}"`;

// A sandbox's refusal to start a program is thrown, not called back.
const notStarted = error => ({ code: -1, stderr: localCause(error) ?? error.message });
function execute(binary, args, timeout = 30_000) {
 return new Promise(resolve => execFile(binary, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 65536 }, (error, stdout, stderr) => {
  const exited = !error || typeof error.code === 'number';
  resolve({ code: exited ? error?.code ?? 0 : -1, stdout: stdout ?? '',
   stderr: exited ? stderr ?? '' : localCause(error) ?? (error.killed ? `no answer within ${Math.ceil(timeout / 1000)} seconds` : `ended by ${error.signal}`) });
 })).catch(notStarted);
}
// The manager's own words and code, then what the owner can do about them.
function serviceError(operation, binary, args, { code, stderr }) {
 const said = redact(String(stderr ?? '').replace(/^Try re-running the command as root.*$/m, '')).replace(/\s+/g, ' ').trim().slice(0, 300);
 const command = [basename(binary), ...args].join(' ');
 const next = basename(binary) === 'launchctl'
  ? 'Run the same command again in the Terminal app of the person signed in to this Mac: an agent’s sandbox or a remote login can block it. If it fails there too, log out of the Mac, log in and run it once more.'
  : 'Check that systemctl --user status works in your own login, then run the same command again there: an agent’s sandbox can block it.';
 return Error(`Could not ${operation} the Business background service. ${command} ${code < 0 ? 'failed' : `failed with exit ${code}`}${said ? `: ${said.replace(/[.\s]+$/, '')}` : ''}. ${next}`);
}
function options(input = {}) {
 const home = input.home ?? homedir(), platform = input.platform ?? process.platform;
 if (!isAbsolute(home) || !['darwin', 'linux'].includes(platform)) throw new Error('Business background services require macOS or Linux and an absolute home directory.');
 const stateDir = input.stateDir ?? (input.home === undefined ? stateDirectory() : join(home, '.rer', 'business'));
 if (!isAbsolute(stateDir)) throw new Error('Business service state directory must be absolute.');
 const joinId = input.joinId;
 if (joinId !== undefined && !/^[a-f0-9]{24}$/.test(joinId)) throw Error('Invalid Business service identity.');
 const label = joinId ? `com.runeditrun.business.${joinId}` : legacyLabel;
 const unit = joinId ? `rer-business-${joinId}.service` : legacyUnit;
 return { ...input, home, platform, stateDir, label, unit, run: input.run ?? execute };
}
function servicePath({ home, platform, label, unit }) {
 return platform === 'darwin' ? join(home, 'Library', 'LaunchAgents', `${label}.plist`) : join(home, '.config', 'systemd', 'user', unit);
}
async function readOptional(path) {
 try {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Business service path is not a regular file.');
  return await readFile(path, 'utf8');
 } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
async function atomic(path, text) {
 const temporary = `${path}.${randomUUID()}.tmp`;
 try { await writeFile(temporary, text, { mode: 0o600, flag: 'wx' }); await rename(temporary, path); }
 finally { await unlink(temporary).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
}
async function checkedRun(run, binary, args, operation) {
 const result = await run(binary, args);
 if (result.code !== 0) throw serviceError(operation, binary, args, result);
}
async function missingParents(directory, home) {
 const missing = [];
 for (let path = directory; path !== home && path !== dirname(path); path = dirname(path)) {
  try { await lstat(path); break; } catch (e) { if (e.code !== 'ENOENT') throw e; missing.push(path); }
 }
 return missing;
}
async function removeEmpty(paths) {
 for (const path of [...new Set(paths)].sort((a, b) => b.length - a.length)) await rmdir(path).catch(e => {
  if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e;
 });
}

/** Call only after specific service-install consent. No credentials are placed
 * in the unit, process arguments, environment, or service receipt.
 */
export async function checkJoinService() {
 const [binary, ...args] = process.platform === 'darwin'
  ? ['/bin/launchctl', 'print', `gui/${process.getuid()}`]
  : ['systemctl', '--user', 'show', '--property=Version', '--value'];
 // A populated launchd GUI domain can print more than execute's output limit.
 const result = await new Promise(resolve => {
  const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'], signal: AbortSignal.timeout(30_000) });
  let stderr = '';
  child.stderr.on('data', chunk => { if (stderr.length < 4_096) stderr += chunk; });
  child.once('error', error => resolve(error.name === 'AbortError' ? { code: -1, stderr: 'no answer within 30 seconds' } : notStarted(error)));
  child.once('close', (code, signal) => resolve({ code: code ?? -1, stderr: signal ? `ended by ${signal}` : stderr }));
 }).catch(notStarted);
 if (result.code !== 0) throw serviceError('reach the service manager for', binary, args, result);
}

// Only 113 means launchd does not know the job. A refused or unreadable
// query must not turn into permission to bootstrap or replace it.
async function launchdJob(o, target, timeout) {
 const args = ['print', target], result = await o.run('/bin/launchctl', args, timeout);
 if (result.code === 113) return null;
 if (result.code !== 0) throw serviceError('check the status of', '/bin/launchctl', args, result);
 return result;
}

function launchdRunning(job) {
 if (!job) return false;
 const state = job.stdout?.match(/^\s*state = (.+)$/m)?.[1].trim();
 if (state === 'running') return true;
 if (['not running', 'waiting', 'exited'].includes(state)) return false;
 throw Error('Could not confirm the Business background service state from launchd. Check the service in your own login.');
}

// is-active exits 3 even during shutdown and restart. Removing the unit
// can change LoadState to not-found while ActiveState is still active.
async function systemdState(o, timeout) {
 const args = ['--user', 'show', '--property=LoadState', '--property=ActiveState', o.unit];
 const result = await o.run('systemctl', args, timeout);
 const lines = result.stdout?.trim().split('\n') ?? [];
 const load = lines.find(line => line.startsWith('LoadState='))?.slice('LoadState='.length);
 const active = lines.find(line => line.startsWith('ActiveState='))?.slice('ActiveState='.length);
 if (result.code !== 0 && !(result.code === 4 && load === 'not-found')) {
  throw serviceError('check the status of', 'systemctl', args, result);
 }
 if (lines.length !== 2 || !['loaded', 'not-found'].includes(load) || !active) throw Error('Could not confirm the Business background service state from systemd.');
 return active;
}

// Probe immediately. A slow manager consumes the same budget as the pauses.
async function waitForExit(check, seconds) {
 const deadline = performance.now() + seconds * 1000;
 for (;;) {
  const remaining = Math.ceil(deadline - performance.now());
  if (remaining <= 0) break;
  if (await check(remaining)) return;
  const delay = deadline - performance.now();
  if (delay <= 250) break;
  await pause(250);
 }
 throw Error(`Could not confirm that the Business background service stopped within ${seconds} seconds.`);
}

// bootout answers while launchd still ends the service. Only a missing job
// proves removal, even if the loaded job no longer reports a running process.
async function bootOut(o, target, wait = true) {
 await checkedRun(o.run, '/bin/launchctl', ['bootout', target], 'stop');
 if (wait) await waitForExit(async timeout => !await launchdJob(o, target, timeout), 30);
}

async function activateService(o, path, startStopped = false) {
 const { label, unit } = o;
 if (o.platform === 'darwin') {
  const target = `gui/${process.getuid()}`;
  // A repeated connect can reuse the already-loaded, exactly-owned service.
  const loaded = await launchdJob(o, `${target}/${label}`);
  if (!loaded) await checkedRun(o.run, '/bin/launchctl', ['bootstrap', target, path], 'start');
  else if (startStopped && !launchdRunning(loaded)) await checkedRun(o.run, '/bin/launchctl', ['kickstart', `${target}/${label}`], 'restart');
 } else {
  await checkedRun(o.run, 'systemctl', ['--user', 'daemon-reload'], 'reload');
  await checkedRun(o.run, 'systemctl', ['--user', 'enable', '--now', unit], 'start');
 }
}

// A manager can accept a start request without keeping the helper running.
export async function confirmDesktopService(input) {
 const { installed, running } = await serviceStatus(input).catch(error => {
  throw Error(`This computer is paired. The desktop helper may already be running. ${error.message}`);
 });
 if (!installed || !running) {
  const problem = installed ? 'is installed but could not be confirmed running. It may already have started' : 'has no installed service file';
  throw Error(`This computer is paired. The desktop helper ${problem}. To start it, run the same Connect command with --mode desktop in this folder.`);
 }
}

// A normal restart reuses the exact package and harness recorded in the owned
// service file, even if the npx that checks it later is a newer release.
export async function resumeService(input) {
 const o = options(input), status = await serviceStatus(o);
 if (!status.installed) return false;
 if (!status.running) {
  await activateService(o, servicePath(o), true);
  await confirmDesktopService(o);
 }
 return true;
}

export async function installService(input = {}) {
 if (input.consent !== true) throw new Error('Installing the Business background service requires explicit consent.');
 const o = options(input), path = servicePath(o), receiptPath = join(o.stateDir, 'service.json');
 const node = await realpath(input.nodePath ?? process.execPath);
 const entrypoint = await realpath(input.entrypoint ?? fileURLToPath(new URL('../../bin/rer.mjs', import.meta.url)));
 if (!isAbsolute(node) || !isAbsolute(entrypoint) || !(await stat(node)).isFile() || !(await stat(entrypoint)).isFile()) throw new Error('Business requires an absolute Node executable and rer entrypoint.');
 const log = join(o.stateDir, 'service.log'), errorLog = join(o.stateDir, 'service-error.log');
 const environmentPath = `${dirname(node)}:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`;
 // Chosen state and credential folders go with the service; only paths, no secrets.
 const credentials = credentialDirectory();
 const environment = [['HOME', o.home], ['PATH', environmentPath], ...(o.stateDir !== join(o.home, '.rer', 'business') ? [['RER_BUSINESS_STATE_DIR', o.stateDir]] : []), ...(credentials !== null ? [['RER_BUSINESS_CREDENTIAL_DIR', credentials]] : [])];
 const { label, unit } = o;
 const args = [node, entrypoint, ...(o.joinId ? [join(o.stateDir, 'starter.json'), ...(o.harnessRevision ? [o.harnessRevision] : [])] : ['business', 'run'])];
 const text = o.platform === 'darwin'
  ? `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${label}</string>\n<key>ProgramArguments</key><array>${args.map(arg => `<string>${xml(arg)}</string>`).join('')}</array>\n<key>EnvironmentVariables</key><dict>${environment.map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`).join('')}</dict>\n<key>WorkingDirectory</key><string>${xml(o.home)}</string>\n<key>RunAtLoad</key><true/><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>\n<key>ThrottleInterval</key><integer>30</integer><key>Umask</key><integer>63</integer>\n<key>StandardOutPath</key><string>${xml(log)}</string><key>StandardErrorPath</key><string>${xml(errorLog)}</string>\n</dict></plist>\n`
  : `[Unit]\nDescription=Run Edit Run Business ${o.joinId ? 'starter' : 'executor'}\nAfter=network-online.target\n\n[Service]\nType=simple\nExecStart=${args.map(value => unitValue(value).replaceAll('$', () => '$$')).join(' ')}\nWorkingDirectory=${o.joinId ? o.home.replaceAll('%', '%%') : unitValue(o.home)}\nEnvironment=${environment.map(([key, value]) => unitValue(`${key}=${value}`)).join(' ')}\nRestart=on-failure\nRestartSec=30\nUMask=0077\n\n[Install]\nWantedBy=default.target\n`;
 const existing = await readOptional(path), oldReceipt = await readOptional(receiptPath);
 const receipt = oldReceipt && JSON.parse(oldReceipt);
 if (receipt && receipt.path !== path) throw Error('Remove the existing Business service before installing a different service.');
 if (existing !== null && (!receipt || receipt.hash !== digest(existing))) throw new Error('A background service already exists at the Business service path; it was not overwritten.');
 if (oldReceipt && existing !== null && existing !== text) throw new Error('Remove the existing Business service before changing its installation paths.');
 const createdDirectories = receipt ? receipt.createdDirectories ?? [] : [...await missingParents(dirname(path), o.home), ...await missingParents(o.stateDir, o.home)];
 await mkdir(o.stateDir, { recursive: true, mode: 0o700 });
 await mkdir(dirname(path), { recursive: true, mode: 0o700 });
 // Write ownership before installation so an interrupted install is removable.
 await atomic(receiptPath, JSON.stringify({ version: 1, platform: o.platform, path, hash: digest(text), createdDirectories }) + '\n');
 if (existing === null) await writeFile(path, text, { flag: 'wx', mode: 0o600 });
 await activateService(o, path, input.startStopped);
 return { installed: true, platform: o.platform, path };
}

/** Removes only receipt-bound files. An edited/replaced unit is left for the
 * owner instead of unlinking somebody else's service. With stop: false the
 * service keeps running without its files until stopService ends it (a joined
 * computer's service may be running the very command that removes it).
 */
export async function removeService(input = {}) {
 const o = options(input), { label, unit } = o, receiptPath = join(o.stateDir, 'service.json'), stop = input.stop !== false;
 const raw = await readOptional(receiptPath);
 if (raw === null) return { removed: false };
 const receipt = JSON.parse(raw), path = servicePath(o), existing = await readOptional(path);
 if (receipt.version !== 1 || receipt.platform !== o.platform || receipt.path !== path || existing !== null && digest(existing) !== receipt.hash) throw new Error('The Business service file changed outside rer; it was left intact.');
 if (o.platform === 'darwin') {
  const target = `gui/${process.getuid()}/${label}`;
  if (stop && await launchdJob(o, target)) await bootOut(o, target);
 } else if (existing !== null || stop) {
  await checkedRun(o.run, 'systemctl', ['--user', 'disable', ...(stop ? ['--now'] : []), unit], 'stop');
 }
 if (existing !== null) {
  if (await readOptional(path) !== existing) throw new Error('The Business service changed while disconnecting; retry after checking it.');
  await unlink(path);
 }
 if (o.platform === 'linux') await checkedRun(o.run, 'systemctl', ['--user', 'daemon-reload'], 'reload');
 const files = ['service.log', 'service-error.log', ...(stop && !input.keepReceipt ? ['service.json'] : [])];
 for (const name of files) await unlink(join(o.stateDir, name)).catch(e => { if (e.code !== 'ENOENT') throw e; });
 const allowedDirectories = new Set();
 for (const start of [dirname(path), o.stateDir]) for (let dir = start; dir !== o.home && dir !== dirname(dir); dir = dirname(dir)) allowedDirectories.add(dir);
 await removeEmpty((receipt.createdDirectories ?? []).filter(dir => allowedDirectories.has(dir)));
 return { removed: true };
}

/** A helper stopping itself must be able to leave immediately. Foreground
 * disconnect asks for confirmation before discarding the service receipt. */
export async function stopService(input = {}) {
 const o = options(input);
 if (o.platform === 'darwin') {
  const target = `gui/${process.getuid()}/${o.label}`;
  if (await launchdJob(o, target)) await bootOut(o, target, o.waitForExit);
 } else {
  const args = ['--user', '--no-block', 'stop', o.unit];
  const stopped = await o.run('systemctl', args);
  if (stopped.code !== 0) {
   // A retry can find that the previous stop already finished.
   if (await systemdState(o) !== 'inactive') throw serviceError('stop', 'systemctl', args, stopped);
  } else if (o.waitForExit) {
   await waitForExit(async timeout => await systemdState(o, timeout) === 'inactive', 5);
  }
 }
}

// Without its file a service can still run until its manager has ended it.
export async function serviceStatus(input = {}) {
 const o = options(input), { label, unit } = o, raw = await readOptional(join(o.stateDir, 'service.json'));
 if (raw === null) return { installed: false, running: false };
 const receipt = JSON.parse(raw), path = servicePath(o), existing = await readOptional(path);
 if (receipt.version !== 1 || receipt.path !== path || receipt.platform !== o.platform || existing !== null && digest(existing) !== receipt.hash) throw new Error('The Business service file changed outside rer.');
 const installed = existing !== null;
 if (o.platform === 'darwin') {
  const job = await launchdJob(o, `gui/${process.getuid()}/${label}`);
  const running = launchdRunning(job);
  if (o.checkExit && !installed && job && !running) return { installed, running, pending: true };
  return { installed, running };
 }
 if (o.checkExit) {
  const state = await systemdState(o);
  if (state === 'inactive' || state === 'active') return { installed, running: state === 'active' };
  // Failure is terminal for Connect, but only inactive confirms removal.
  if (state === 'failed') return { installed, running: false, failed: true };
  return { installed, running: false, pending: true, stopping: state === 'deactivating' };
 }
 const args = ['--user', 'is-active', '--quiet', unit], result = await o.run('systemctl', args);
 // systemctl uses 3 for inactive and 4 for a missing unit. A manager
 // failure (including a timeout) tells us nothing about a running helper.
 if (result.code !== 0 && result.code !== 3 && !(result.code === 4 && !installed)) {
  throw serviceError('check the status of', 'systemctl', args, result);
 }
 return { installed, running: result.code === 0 };
}
