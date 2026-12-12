import { pidExists } from '../../modules/job-queue/processes.mjs';
import { rerInvocation } from '../shared.mjs';
import { mkdir, readFile, readdir, writeFile, rename, chmod, open, unlink, rm, rmdir, lstat, utimes } from 'node:fs/promises';
import { readFileSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { localCause } from './errors.mjs';
import { rerHome } from '../rer-home.mjs';

// RER_BUSINESS_STATE_DIR names the folder itself, for agent sandboxes that may write only
// inside their working folder; RER_HOME (rer-home.mjs) chooses business/ inside it. Without
// either the state lives in ~/.rer/business. RER_STATE_DIR belongs to rer demo and is never read here.
export const chosenStateDirectory = () => Boolean(process.env.RER_BUSINESS_STATE_DIR || process.env.RER_HOME);
export function stateDirectory() {
 const chosen = process.env.RER_BUSINESS_STATE_DIR;
 if (!chosen) return join(rerHome(), 'business');
 if (chosen.includes('\0')) throw Error('RER_BUSINESS_STATE_DIR must name a folder.');
 return resolve(chosen);
}
export const credentialHandle = (origin, businessId) => `device:${createHash('sha256').update(businessId ? JSON.stringify([origin, businessId]) : origin).digest('hex')}`;
// Old pairing records still own the per-origin key, which disconnect revokes
// and removes once. New pairings never read or overwrite that legacy key.
export const deviceCredentialHandle = state => credentialHandle(state.origin, state.credentialVersion === 2 ? state.businessId : undefined);

async function loadJson(name) {
 const path = join(stateDirectory(), name);
 let text;
 try { text = await readFile(path, 'utf8'); }
 // Under a path that is not a folder (ENOTDIR) nothing can have been saved yet.
 catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null; throw error; }
 try { return JSON.parse(text); }
 catch { throw Error(`Business could not read ${path}: it is not valid JSON. Remove it, or run ${rerInvocation()} business disconnect, then pair again.`); }
}

export const loadState = () => loadJson('state.json');
export const loadJoinPending = () => loadJson('join-pending.json');
export const loadStarterWakes = () => loadJson('starter-wakes.json');
export const loadPending = () => loadJson('pairing.json');
export const savePending = pending => saveJson('pairing.json', pending);
export async function clearPending() {
 await unlink(join(stateDirectory(), 'pairing.json')).catch(error => { if (error.code !== 'ENOENT') throw error; });
}

// Only non-secret configuration and progress belong here. Credentials and task
// grants remain in the selected credential store and memory, respectively.
export async function saveState(state) {
 return saveJson('state.json', state);
}

// Keep paired state and short-lived bearer files private, and replace each file atomically.
export async function saveJson(name, value) {
 const directory = stateDirectory();
 await mkdir(directory, { recursive: true, mode: 0o700 });
 await chmod(directory, 0o700);
 const temporary = join(directory, `${randomUUID()}.tmp`);
 try {
  await writeFile(temporary, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temporary, join(directory, name));
 } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

/** Before a pairing starts or an approval is collected, prove the state
 * folder takes the same private create, write and replace the pairing needs.
 * Folders made only for the check are removed again, so a refused connect
 * leaves nothing behind.
 */
export async function checkStateWritable() {
 const directory = stateDirectory(), probe = join(directory, `${randomUUID()}.tmp`), created = [];
 for (let path = directory; path !== dirname(path); path = dirname(path)) {
  try { await lstat(path); break; } catch (error) { if (error.code !== 'ENOENT') break; created.push(path); }
 }
 try {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  await writeFile(probe, '{}\n', { mode: 0o600, flag: 'wx' });
  await rename(probe, probe + '.check');
  await unlink(probe + '.check');
 } catch (error) {
  await unlink(probe).catch(() => {});
  const fix = chosenStateDirectory()
   ? 'Allow writes to that folder in this session, or set RER_HOME to a folder this session can write'
   : 'Allow writes to that folder, or set RER_HOME to a folder this session can write (in Codex, one inside the working folder, such as RER_HOME="$PWD/.rer-home", which keeps all of rer there)';
  throw Error(`Business cannot save its state in ${directory}: ${localCause(error) ?? error.message}. Nothing was sent. ${fix}, then run the connect command again.`);
 } finally {
  for (const path of created) await rmdir(path).catch(() => {});
 }
}

// Files this CLI writes in its state folder. A folder named by RER_BUSINESS_STATE_DIR
// may hold other things, so only these are removed from it.
const owned = /^(?:(?:state|pairing|progress|permissions|service|starter|starter-wakes|starter-events|starter-watch|join-pending|carried)\.json|mcp-token-[0-9a-f]{64}\.json|(?:run|pairing)\.lock|disconnect|service(?:-error)?\.log|discovery-[A-Za-z0-9_.:-]+\.(?:json|tmp)|export-[0-9a-f]{32}\.bundle|.*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp(?:\.check)?)$/;
/** After a revocation whose local cleanup was refused, keep only what a later
 * disconnect needs to finish: the state and the receipts of what remains. */
export async function removeWorkFiles(keep = ['state.json', 'permissions.json', 'service.json']) {
 let entries;
 try { entries = await readdir(stateDirectory()); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
 for (const name of entries) if (owned.test(name) && !keep.includes(name)) await rm(join(stateDirectory(), name), { recursive: true, force: true });
}

export async function removeStateDirectory({ keep = [] } = {}) {
 const directory = stateDirectory();
 if (!chosenStateDirectory() && !keep.length) {
  await rm(directory, { recursive: true, force: true });
  // Remove only an empty parent; other rer commands may own it.
  await rmdir(dirname(directory)).catch(error => { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; });
  return;
 }
 let entries;
 try { entries = await readdir(directory); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
 for (const name of entries) if (owned.test(name) && !keep.includes(name)) await rm(join(directory, name), { recursive: true, force: true });
 // The credentials folder goes only once its credentials have been removed.
 await rmdir(join(directory, 'credentials')).catch(error => { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; });
 await rmdir(directory).catch(error => { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; });
}

// run.lock holds the supervisor's process id, and its time is refreshed while
// it runs. A lock whose process is gone, or that has not been refreshed for
// two minutes (a process id a sandbox cannot check), is stale and replaced.
const lockFresh = 120_000;
export const lockPath = () => join(stateDirectory(), 'run.lock');
export async function liveSupervisor(path = lockPath()) {
 let text, info;
 try { [text, info] = await Promise.all([readFile(path, 'utf8'), lstat(path)]); }
 catch (error) { if (error.code === 'ENOENT') return null; throw error; }
 // A lock is written right after it is created; give an empty one a moment.
 if (!text) return Date.now() - info.mtimeMs < 5_000 ? 'starting' : null;
 const pid = Number(text);
 if (!Number.isSafeInteger(pid) || pid <= 0) return null;
 if (!pidExists(pid)) return null;
 return Date.now() - info.mtimeMs > lockFresh ? null : pid;
}

/** Take run.lock, replacing a stale one. The returned release removes it; it is
 * also removed on every exit of this process, including after a signal. */
export async function lockSupervisor() {
 const directory = stateDirectory(), path = lockPath();
 await mkdir(directory, { recursive: true, mode: 0o700 });
 for (let attempt = 0; attempt < 2; attempt++) {
  try {
   const file = await open(path, 'wx', 0o600);
   await file.writeFile(String(process.pid)); await file.close();
   const refresh = setInterval(() => { const now = new Date(); utimes(path, now, now).catch(() => {}); }, 30_000);
   refresh.unref();
   const exit = () => { try { if (readFileSync(path, 'utf8') === String(process.pid)) unlinkSync(path); } catch { /* Already gone. */ } };
   process.once('exit', exit);
   const release = async () => { clearInterval(refresh); process.off('exit', exit); exit(); };
   // A signal is often followed closely by SIGKILL (an agent closing its
   // terminal), so a signal handler removes the lock synchronously at once.
   release.now = exit;
   return release;
  } catch (error) {
   if (error.code !== 'EEXIST') throw error;
   const pid = await liveSupervisor(path);
   if (pid) throw Error(`A Business supervisor is already running for this computer${pid === 'starting' ? '' : ` (process ${pid})`}. Let it keep working, or stop it before starting another.`);
   await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
 }
 throw Error('Could not acquire Business supervisor lock.');
}

/** Serialize the pending read, start and save. Contenders wait, then resume
 * the saved pairing; the lock never covers the foreground approval wait. */
export async function lockPairing(signal) {
 const directory = stateDirectory(), path = join(directory, 'pairing.lock'), created = [];
 for (let parent = directory; parent !== dirname(parent); parent = dirname(parent)) {
  try { await lstat(parent); break; } catch (error) { if (error.code !== 'ENOENT') break; created.push(parent); }
 }
 const cleanDirectories = async () => { for (const parent of created) await rmdir(parent).catch(() => {}); };
 let file;
 try {
  while (true) {
   signal?.throwIfAborted();
   await mkdir(directory, { recursive: true, mode: 0o700 });
   try { file = await open(path, 'wx', 0o600); }
   catch (error) {
    if (error.code === 'ENOENT') continue; // A failed starter removed its empty folder.
    if (error.code !== 'EEXIST') throw error;
    if (await liveSupervisor(path)) await delay(50, undefined, { signal });
    else await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    continue;
   }
   try { await file.writeFile(String(process.pid)); } finally { await file.close(); }
   const refresh = setInterval(() => { const now = new Date(); utimes(path, now, now).catch(() => {}); }, 30_000);
   refresh.unref();
   const exit = () => { try { if (readFileSync(path, 'utf8') === String(process.pid)) unlinkSync(path); } catch { /* Already gone. */ } };
   process.once('exit', exit);
   let released = false;
   return async () => {
    if (released) return;
    released = true;
    clearInterval(refresh); process.off('exit', exit); exit();
    await cleanDirectories();
   };
  }
 } catch (error) {
  if (file) await unlink(path).catch(() => {});
  await cleanDirectories();
  throw error;
 }
}
