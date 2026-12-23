import { startCarryRefresh } from './carry.mjs';
import { randomUUID } from 'node:crypto';
import { access, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pause } from './api.mjs';
import { paired, revokedByServer, revokedText } from './local-commands.mjs';
import { nextQuestions, ownerLink, waitingFor, agentWaiting } from './questions.mjs';
import { lockSupervisor, stateDirectory, saveState, loadState } from './state.mjs';
import { loadProgress, saveProgress } from './progress.mjs';
import { Lease } from './lease.mjs';
import { runDiscovery } from './discovery-task.mjs';
import { applyChoices } from './choices.mjs';
import { describe, unconfirmed } from './errors.mjs';
import { serverSaid } from './refusal.mjs';

// The one task this computer performs itself: the names-only folder scan. Move in and every other step is reported by `next`.
const kinds = new Set(['discover.local']);
export function supportsTaskKind(kind) { return kinds.has(kind); }
const checkIn = 25_000;

/** Work this computer's tasks. It says what it is doing and what it waits
 * for, applies the owner's choices at every check-in, and removes run.lock on
 * every exit, including Ctrl-C, SIGTERM and a closed terminal (SIGHUP). */
export async function run({ once = false } = {}) {
 const { state, api } = await paired(), directory = stateDirectory();
 const unlock = await lockSupervisor(), stop = new AbortController();
 // A terminal's Ctrl-C reaches npx and this process together, and npx then
 // forwards another SIGINT, which can arrive at any moment until this process
 // has exited. So the handlers stay for the rest of the process: a repeated
 // signal finds them instead of Node's default action, which would end the
 // process before it hands its lease back, removes run.lock or says it stopped.
 // Each one removes run.lock (again, harmlessly); the first one stops the run.
 const interrupted = signal => () => { unlock.now(); stop.abort(Object.assign(Error('Business supervisor stopped.'), { signal })); };
 for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, interrupted(signal));
 const monitor = setInterval(() => { access(join(directory, 'disconnect')).then(() => stop.abort(Error('Business supervisor stopped for disconnect.')), () => {}); }, 250);
 let progress, stopCarry, said = '', held = null, summaries = [];
 const say = text => { if (text !== said) { said = text; process.stdout.write(text + '\n'); } };
 // An agent step that waits is said in its own words, never as "Nothing yet".
 const waits = () => agentWaiting(summaries);
 const idle = () => waitingFor(state);
 try {
  stopCarry = await startCarryRefresh(api, state, stop.signal);
  progress = await loadProgress();
  // A claim saved before this computer stopped is the task it was doing.
  held = progress.pendingClaim?.task_id ?? null;
  await unlink(join(directory, 'disconnect')).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!once) process.stdout.write(`Business run is working this computer's tasks for ${ownerLink(state)}. It checks in every ${checkIn / 1000} seconds and keeps going until you stop it (Ctrl-C).\n`);
  do {
   const { serviceInstalled } = await applyChoices(api, state, { signal: stop.signal });
   if (serviceInstalled && !once) {
    process.stdout.write('The background service now works this computer\'s tasks, so this run stops here.\n');
    return;
   }
   if (!progress.pendingClaim) {
    summaries = await nextQuestions(api, state, stop.signal);
    const selected = summaries.find(task => kinds.has(task.kind) && ['ready','leased'].includes(task.state));
    if (!selected) {
     const waiting = waits();
     say(waiting.length ? waiting.join('\n') : idle());
     if (once) { if (!waiting.length) process.stdout.write('Nothing yet.\n'); return; }
     await pause(checkIn, stop.signal); continue;
    }
    held = selected.state === 'leased' ? selected.task_id : null;
    progress.pendingClaim = { claim_id: randomUUID(), task_id: selected.task_id };
    await saveProgress(progress);
   }
   let claimed;
   try { claimed = await api.post('/api/business/executors/claim', { ...progress.pendingClaim, wait_seconds: 25 }, { signal: stop.signal }); }
   catch (error) {
    if (!error.definiteRefusal || error.status !== 409) throw error;
    progress = {}; await saveProgress(progress);
    held = null;
    if (once) throw error;
    say(describe(error));
    await pause(checkIn, stop.signal); continue;
   }
   if (claimed?.task !== null && (!claimed?.task || claimed.task.id !== progress.pendingClaim.task_id
    || claimed.task.state !== 'leased' || claimed.task.fence !== claimed.fence || !(Date.parse(claimed.lease_expires_at) > Date.now())))
    throw unconfirmed('Business did not confirm the task claim.');
   if (!claimed.task) {
    const interrupted = held === progress.pendingClaim?.task_id;
    progress = {}; await saveProgress(progress);
    // A task this computer held before it was stopped stays leased until the
    // lease ends; then the server returns it to ready with its checkpoint.
    if (!claimed.task && interrupted) say('Waiting for the server to hand back the task this computer was doing when it stopped; its earlier lease has not ended yet.');
    if (once && !claimed.task) {
     // Only with no agent step waiting does run say "Nothing yet".
     const waiting = interrupted ? [] : waits();
     if (!interrupted) say(waiting.length ? waiting.join('\n') : idle());
     if (!interrupted && !waiting.length) process.stdout.write('Nothing yet.\n');
     return;
    }
    continue;
   }
   if (!kinds.has(claimed.task.kind) || claimed.task.kind_version !== 1) throw Error('Business server returned an unimplemented task kind.');
   const lease = new Lease(api, claimed, progress, stop.signal);
   let finished = false, released = false, failure;
   try {
    progress.current = { kind: claimed.task.kind, checkpoint: claimed.task.checkpoint, uploadedBytes: claimed.task.checkpoint?.bytes_done ?? 0 };
    await saveProgress(progress);
    const page = claimed.task.checkpoint?.page;
    say(page ? `Resuming the names-only scan of this computer's allowed folders from page ${page + 1}.` : 'Scanning this computer\'s allowed folders for tool names (names only; no file contents leave this computer).');
    const result = await runDiscovery({ task: claimed.task, grant: claimed.grant, checkpoint: claimed.task.checkpoint, signal: lease.signal,
     send: (destination, body) => lease.send(destination, body), stateDir: directory,
     saveCheckpoint: async checkpoint => {
      await lease.checkpointSaved(checkpoint);
      if (checkpoint.page) process.stdout.write(`Sent page ${checkpoint.page} of ${checkpoint.total}; the server has ${checkpoint.records_done} names and saved this checkpoint.\n`);
     } });
    await lease.complete(); finished = true;
    await result.cleanup();
    if (!state.discovered) { state.discovered = true; await saveState(state); }
    say('Business discover.local completed and checked by the server.');
   } catch (error) { failure = lease.signal.aborted ? lease.signal.reason : error; }
   finally {
    if (!finished && !(failure?.status === 401 && failure.definiteRefusal)) {
     try { await lease.release(stop.signal.aborted ? 'handover' : 'failed'); released = true; }
     catch (error) { if (error.status === 401 && error.definiteRefusal && !failure?.outcomeUnknown) failure = error; }
    }
    await lease.close();
    if (finished || released) { progress = {}; await saveProgress(progress); }
   }
   if (failure) throw failure;
   if (once) return;
  } while (!stop.signal.aborted);
 } catch (error) {
  if (error.deviceUnauthorized && !state.joinService) {
   const revoked = await revokedByServer(state);
   process.stderr.write(`Business pairing expired or was revoked, so this supervisor stopped. This computer was ${await revokedText(revoked)}${serverSaid(error.reason)}\n`);
  } else if (!stop.signal.aborted) throw error;
 } finally {
  await stopCarry?.();
  clearInterval(monitor);
  await unlock();
  if (stop.signal.reason?.signal) process.stdout.write(`Business supervisor stopped (${stop.signal.reason.signal}). Check the current task in Business against the saved checkpoint.\n`);
 }
}
