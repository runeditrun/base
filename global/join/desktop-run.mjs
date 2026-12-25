// One user service per paired computer. The existing company starter handles the agent
// and its durable wakes. The existing scan supervisor handles only the consented scan.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ownRoot } from '../package-info.mjs';
import { carryAsks } from './carry-asks.mjs';
import { starterConfig } from './verified-starter.mjs';
import { paired, revokedByServer } from '../../cli/business/local-commands.mjs';
import { applyChoices } from '../../cli/business/choices.mjs';
import { removeService, stopService } from '../../cli/business/service.mjs';
import { saveState, stateDirectory } from '../../cli/business/state.mjs';

function child(args, cwd, env, keepWithHelper = false) {
 const process = spawn(processExec, args, { cwd, env, stdio: keepWithHelper ? ['ignore', 'inherit', 'inherit', 'ipc'] : 'inherit' });
 const done = new Promise((resolve, reject) => {
  process.once('error', reject);
  process.once('exit', (code, signal) => resolve(signal ? 1 : code));
 });
 return { done, stop: () => process.kill('SIGTERM') };
}
const processExec = process.execPath;

async function serve(file, revision) {
 const { state, credential, api } = await paired();
 if (!state.desktopService || file !== join(stateDirectory(), 'starter.json')) throw Error('The helper needs its paired desktop configuration.');
 const config = await starterConfig(file);
 if (config.folder !== state.workingFolder || !config.desktop || config.origin !== state.origin || config.rer !== join(ownRoot, 'global', 'rer.mjs')) throw Error('The helper configuration differs from its pairing.');
 const stop = new AbortController(), carrying = new AbortController();
 const finish = () => stop.abort();
 process.once('SIGTERM', finish); process.once('SIGINT', finish);
 let starter, scan, ended = false, remove = false;
 const removeFiles = () => removeService({ joinId: state.desktopService, stop: false });
 async function stopChildren() {
  const old = [starter, scan].filter(Boolean);
  starter = scan = undefined;
  for (const worker of old) worker.stop();
  await Promise.allSettled(old.map(worker => worker.done));
 }
 void carryAsks({ state, credential, signal: carrying.signal });
 try {
  let waiting = false;
  for (let wait = 0; !stop.signal.aborted; wait = 25_000) {
   await delay(wait, undefined, { signal: stop.signal }).catch(error => { if (!stop.signal.aborted) throw error; });
   if (stop.signal.aborted) break;
   let self;
   try {
    ({ self } = await applyChoices(api, state, { servicing: true, signal: stop.signal }));
    waiting = false;
   } catch (error) {
    if (stop.signal.aborted && error === stop.signal.reason) break;
    if (!error.unreachable && ![408, 429, 502, 503, 504].includes(error.status)) throw error;
    // Leave a running pass alone, but never start work from the last reply.
    if (!waiting) console.error('Business is temporarily unavailable. The desktop helper will check again.');
    waiting = true;
    continue;
   }
   if (!self) throw Error('Business could not confirm this computer’s desktop choice.');
   if (stop.signal.aborted) break;
   if (!self.desktop_management || self.optIns?.installService !== true) {
    await stopChildren();
    state.applied = { ...state.applied, installService: false };
    await saveState(state);
    await removeFiles();
    remove = true;
    break;
   }
   if (self.state !== 'active') await stopChildren();
   else {
    if (!starter) {
     const active = starter = child([join(ownRoot, 'global', 'join', 'start.mjs'), file, revision], config.folder, config.env, true);
     active.done.then(() => {
      if (starter === active && !stop.signal.aborted) { ended = true; stop.abort(); }
     }, () => { ended = true; stop.abort(); });
    }
    // Permission outlives a scan. Only Business knows when another is ready
    // or a claim interrupted on this computer is still leased.
    if (self.local_scan?.allowed !== true) scan?.stop();
    else if (!scan && ['ready', 'leased'].includes(self.local_scan.state)) {
     const active = scan = child([config.rer, 'business', 'run', '--once'], config.folder, config.env);
     active.done.finally(() => { if (scan === active) scan = undefined; }).catch(() => {});
    }
   }
  }
 } catch (error) {
  if (!error.deviceUnauthorized) throw error;
  await stopChildren();
  // The service goes first, so the record of what is left here does not name it.
  try { await removeFiles(); } finally { await revokedByServer(state); }
  remove = true;
 } finally {
  carrying.abort();
  await stopChildren();
  process.off('SIGTERM', finish); process.off('SIGINT', finish);
 }
 // The manager ends this process with its service.
 if (remove) await stopService({ joinId: state.desktopService });
 else if (ended) throw Error('The company starter stopped. The service manager will restart the helper.');
}

try { await serve(process.argv[2], process.argv[3]); }
catch (error) { console.error(error.message); process.exitCode = 1; }
