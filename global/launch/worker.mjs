import { rerInvocation } from '../../onboarding/rer-invocation.mjs';
// The detached launch worker: node worker.mjs ROOT TOKEN ARGS_JSON REQUESTED_AT
// (REQUESTED_AT: when the `rer dev` that spawned it started, epoch ms).
// It runs in its own session, so killing the `rer dev` that started it (or that
// command's whole process group) leaves it running; a rerun attaches to it.
// rer dev --stop ends it: SIGTERM, or, for a stop that ran before this worker
// claimed the launch, the stop request it reads right after claiming. Either
// way no further step starts, the running one is signalled, and the launch
// reports that it was stopped instead of ready.
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { processInfo } from '../../modules/job-queue/processes.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { liveServers } from '../registry.mjs';
import { LaunchFailure, workerFailure } from './failure.mjs';
import { flagValue, prepare } from './prepare.mjs';
import { claimLaunch, eventLog, launchDirectory, liveWorker, releaseLaunch, serverRecord, stopRequest } from './state.mjs';
import { failureFrom, startServer } from './steps.mjs';
import { captureFile } from './capture.mjs';

const [root, token, argsJSON, requestedAtText, mode] = process.argv.slice(2), args = JSON.parse(argsJSON), requestedAt = Number(requestedAtText), doorStart = mode === 'door-start';
const checkout = await realpath(root), directory = await launchDirectory(checkout), events = eventLog(directory, token, root);
// Listening before the claim: a stop may signal this worker as soon as it is the holder.
const children = new Set(), stopping = new AbortController();
const stop = () => { stopping.abort(); for (const child of children) child.kill('SIGTERM'); };
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, stop);
process.on('SIGHUP', () => {});
const persona = flagValue(args, '--as');
if (await claim()) {
 const logFile = await captureFile(root, join(directory, 'launch.log'));
 const log = text => logFile.write(text + '\n');
 let started, serverExit;
 try {
  if (await stopRequest.covers(directory, requestedAt)) stop();
  stopping.signal.throwIfAborted();
  const prepared = await prepare({ root, args, env: process.env, report: fields => events.write({ event: 'phase', ...fields }), directory, log, children, signal: stopping.signal, doorStart });
  await events.write({ event: 'phase', phase: 'start', message: prepared.own ? 'the app is already running; checking it' : 'starting the app' });
  // A server rer started logs to server.log; asking a running one for its
  // ready lines goes to reuse.log, and names server.log only when rer started it.
  const serverLog = join(directory, 'server.log');
  try {
   started = await startServer(prepared.entry, args, {
    root, env: { ...process.env, ...prepared.added }, logPath: prepared.own ? join(directory, 'reuse.log') : serverLog,
    children, signal: stopping.signal, onExit: exit => { serverExit = exit; },
    note: message => events.write({ event: 'phase', phase: 'note', message }), phase: fields => events.write({ event: 'phase', ...fields }),
   });
  }
  finally { await prepared.release?.(); }
  const record = (await liveServers(process.env)).find(item => item.checkout === checkout);
  const pid = record?.owner?.pid ?? started.pid;
  // The server's PID, and the process rer spawned for it (the same one unless
  // the pin re-runs itself under its own Node), each with its start time.
  const identity = async id => ({ pid: id, start: (await processInfo(id))?.start });
  if (!prepared.own) await serverRecord.write(directory, { ...await identity(pid), spawned: await identity(process.pid) });
  const ours = !prepared.own || (await serverRecord.read(directory))?.pid === pid;
  // A stop that arrived while the server came up finds it registered and
  // stops it; this launch reports the stop rather than a server about to end.
  stopping.signal.throwIfAborted();
  await events.write({ event: 'ready', ready: started.ready, pid, ...(ours ? { log: serverLog } : {}) });
 } catch (error) {
  log(String(error?.stack ?? error));
  const failure = await workerFailure(stopping.signal.aborted ? new LaunchFailure(1, `${rerInvocation()} dev --stop stopped this launch before the app was ready.`) : error, { root });
  await events.write({ event: 'failed', exitCode: failure.exitCode, message: failure.message, error: failure.event });
 } finally {
  await releaseLaunch(directory, token);
  await logFile.close();
 }
 // Release preparation custody at ready, but continue redacting output until
 // the registered server exits. Repeated launches can prepare independently.
 try { await started?.closed; }
 finally {
  // The pinned dispatcher drains its owned runtime in response to SIGTERM.
  // Its caller must see a cleanup failure even after its registry entry is gone.
  if (stopping.signal.aborted && serverExit && ![0, 130, 143].includes(serverExit.code) && !['SIGINT', 'SIGTERM'].includes(serverExit.signal)) {
   const failure = failureFrom(serverExit.code, serverExit.error, serverExit.tail);
   await events.write({ event: 'stop-failed', exitCode: failure.exitCode, message: failure.message, error: failure.event });
  }
 }
}

async function claim() {
 for (;;) {
  if (stopping.signal.aborted || await stopRequest.covers(directory, requestedAt)) {
   await events.write({ event: 'failed', exitCode: 1, message: 'The launch stopped before the app was ready.' });
   return false;
  }
  if (await claimLaunch(directory, token, persona)) return true;
  const holder = await liveWorker(directory);
  if (holder && holder.persona === persona) {
   await events.write({ event: 'redirect', token: holder.token });
   return false;
  }
  // A different persona can share the running server after it is ready. It
  // needs its own handoff, so wait for the current preparation claim to end.
  await delay(200);
 }
}
