// Run the pinned dispatcher's public verbs as children, reading its --json
// events: install and setup to completion, and dev until its `ready` event.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { constants } from 'node:os';
import { createInterface } from 'node:readline';
import { LaunchFailure, reportLaunchFailure } from './failure.mjs';
import { captureFile, captureStderr, launchRedaction } from './capture.mjs';
import { launchDirectory } from './state.mjs';
import { credentialValues } from '../../onboarding/redaction.mjs';
import { waitingLine } from '../../modules/job-queue/waiting.mjs';
const { signals: signalNumbers } = constants;

function events(line) { try { const value = JSON.parse(line); return value && typeof value === 'object' ? value : undefined; } catch { return undefined; } }

// What a child's JSON event means for the person waiting. A job-queue wait
// names the job it waits behind; a server-load or local-state wait has its own line.
export function waitingNote(event) {
 if (event.event === 'migration-retry') return event.message;
 if (event.event === 'waiting') return event.phase ? event.message : waitingLine(event);
 if (event.event === 'node-selection') return event.message;
 if (event.event === 'port') return `using port ${event.port}`;
 if (event.event === 'warning' && event.code === 'new_session_secret') return event.message;
 return undefined;
}

// A pin from before 0.2.151 names `rer setup --port N` as its port recovery,
// which fails on a seed with required setup fields; `rer dev --port N` moves the
// checkout through this launcher on every pin.
const devRecovery = text => text.replace(/rer setup --port (\d+|PORT)/g, 'rer dev --port $1');

export function failureFrom(code, error, output, firstLine) {
 const tail = output.trim().split('\n').slice(-5).join('\n');
 const detail = firstLine && firstLine !== tail.split('\n', 1)[0] ? [firstLine, tail].filter(Boolean).join('\n') : tail;
 const message = devRecovery(error?.message || detail || `The command stopped with exit ${code}.`);
 return new LaunchFailure(code || 1, message, error && { ...error, message });
}

function launcherFailure(code, signal, tail, cause) {
 return [cause, launcherOutcome(code, signal), 'Last stderr (up to 40 lines):', tail || '(no stderr)'].filter(Boolean).join('\n');
}

const launcherOutcome = (code, signal) => `The checkout's dev launcher stopped (${signal ? `signal ${signal}, ` : ''}exit ${code}).`;

// A descendant may inherit a pipe and keep it open after the launcher exits.
// Give the launcher's final bytes time to drain without waiting on that process.
function drainAfterExit(child) {
 let timer;
 child.once('exit', () => { timer = setTimeout(() => { child.stdout?.destroy(); child.stderr?.destroy(); }, 250); });
 child.once('close', () => clearTimeout(timer));
}

// Keep the pin's terminal lifetime and ready handoff. Hold terminal JSON
// failures until we can report the delegated cause and its private log.
export async function runLauncher(entry, args, { root, env = process.env, throughLauncher = true }) {
 const json = args.includes('--json');
 if (json && throughLauncher && process.stdout.isTTY && !args.some(arg => ['--detach', '--foreground'].includes(arg))) args = [...args, '--foreground'];
 const stderr = await captureStderr(root, env, text => process.stderr.write(text));
 const child = spawn(process.execPath, ['--', entry, ...args], { cwd: root, env, stdio: ['inherit', json ? 'pipe' : 'inherit', 'pipe'] });
 let delegatedError, delegatedResult;
 if (json) createInterface({ input: child.stdout }).on('line', line => {
  const event = events(line);
  if (event?.event === 'error') delegatedError = event;
  else if (event?.event === 'result' && event.ok === false) delegatedResult = event;
  else process.stdout.write(line + '\n');
 });
 drainAfterExit(child);
 // A second Ctrl-C must not end the wrapper before the pin finishes cleanup.
 let forwarded = false;
 const handlers = new Map(['SIGINT', 'SIGTERM'].map(signal => [signal, () => {
  if (forwarded) return;
  forwarded = true;
  child.kill(signal);
 }]));
 for (const [signal, handler] of handlers) process.on(signal, handler);
 child.stderr.on('data', stderr.write);
 let spawnError;
 child.once('error', error => { spawnError = error.code; });
 try {
  const { code, signal } = await new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));
  const tail = stderr.end();
  if (code === 0) {
   for (const event of [delegatedError, delegatedResult].filter(Boolean)) process.stdout.write(JSON.stringify(event) + '\n');
   return 0;
  }
  const exit = code ?? (signal ? 128 + (signalNumbers[signal] ?? 0) : 1);
  const redaction = launchRedaction(root, { env });
  redaction.addSecrets(credentialValues(delegatedError));
  await redaction.refresh().catch(() => {});
  const error = redaction.clean(delegatedError);
  const cause = error?.message || (spawnError ? `Could not start the launcher (${spawnError}).` : redaction.redact(stderr.firstLine()));
  let message = launcherFailure(exit, signal, redaction.redact(tail), cause), log;
  const event = { code: 'launch_failed', ...error, event: 'error', message, exitCode: exit };
  try {
   const path = join(await launchDirectory(root, env), 'launch.log'), capture = await captureFile(root, path, { env });
   capture.line(JSON.stringify(event));
   await capture.close();
   log = path;
  } catch (error) {
   const code = /^E[A-Z0-9_]+$/.test(error.code ?? '') ? ` (${error.code})` : '';
   message += `\nCould not write the private launch log${code}.`;
  }
  const failure = new LaunchFailure(exit, message, { ...event, message });
  failure.humanMessage = message;
  reportLaunchFailure(failure, { json, log, result: redaction.clean(delegatedResult) });
  return exit;
 } finally {
  for (const [signal, handler] of handlers) process.off(signal, handler);
 }
}

// A child joins the set a stop signals; one spawned as the stop arrives is
// signalled at once rather than left to finish.
function own(children, child, signal) {
 children.add(child);
 if (signal?.aborted) child.kill('SIGTERM');
}

// The queue repeats a wait every 15 seconds; the person hears it again only
// when what it waits behind, or why, changes.
function oncePerWait(note) {
 let last;
 return event => {
  const text = waitingNote(event);
  if (!text) return;
  const key = event.event === 'waiting' && !event.phase ? `${event.ahead?.[0]?.label}|${event.reasonCodes?.join(',')}` : text;
  if (event.event === 'waiting' && key === last) return;
  if (event.event === 'waiting') last = key;
  note(text);
 };
}

// One bounded verb, never prompting: no stdin, --non-interactive, --json.
export async function runVerb(entry, args, { root, env, note, log, children, signal }) {
 signal?.throwIfAborted();
 const stderr = await captureStderr(root, env);
 const child = spawn(process.execPath, ['--', entry, ...args, '--json', '--non-interactive'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
 drainAfterExit(child);
 own(children, child, signal);
 let error, phase = args[0] === 'install' ? 'install' : undefined;
 const tell = oncePerWait(note);
 const lines = createInterface({ input: child.stdout });
 lines.on('line', line => {
  const event = events(line);
  if (event?.event === 'error') error = event;
  if (event?.event === 'startup') { phase = event.phase; note(event.message, event.phase); }
  else if (event) tell(event);
  log(line);
 });
 child.stderr.on('data', data => { stderr.write(data); log(String(data).trimEnd()); });
 const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (exit, signal) => resolve(exit ?? (signal ? 128 : 1))); });
 children.delete(child);
 const output = stderr.end();
 if (code !== 0) {
  const failure = failureFrom(code, error, output, stderr.firstLine());
  const message = phase ? `Dev startup failed during ${phase}.\n${failure.message}` : failure.message;
  throw new LaunchFailure(failure.exitCode, message, failure.event && { ...failure.event, message });
 }
}

// Keep the worker as the capture owner for the server's whole lifetime. Raw
// output is parsed in memory; only redacted bytes reach either captured log.
export async function startServer(entry, args, { root, env, logPath, children, signal, onExit, note = () => {}, phase = () => {} }) {
 signal?.throwIfAborted();
 const stderr = await captureStderr(root, env);
 const capture = await captureFile(root, logPath);
 let child;
 try { child = spawn(process.execPath, ['--', entry, 'dev', ...args, '--json'], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
 catch (error) { await capture.close(); throw error; }
 drainAfterExit(child);
 own(children, child, signal);
 let ready, error, output = '', spawnError, resolveReady;
 const tell = oncePerWait(note);
 const announced = new Promise(resolve => { resolveReady = resolve; });
 const lines = createInterface({ input: child.stdout });
 lines.on('line', line => {
  const event = events(line);
  capture.line(line);
  if (event?.event === 'ready') { ready = event; resolveReady(); }
  if (event?.event === 'error') error = event;
  if (event?.event === 'startup') phase({ phase: event.phase, message: event.message });
  if (event?.event === 'moved') note(`moved this checkout from ${event.from} to ${event.to}; its data is kept`);
  if (event?.event === 'port' && event.busyPort) note(`port ${event.busyPort} is in use, so this run serves on ${event.url}; the checkout keeps port ${event.busyPort}`);
  // Dev's own preparation (migrations, the first build) waits in the job queue too.
  if (event?.event === 'waiting' || event?.event === 'migration-retry') tell(event);
  if (!event) output = (output + line + '\n').slice(-8192);
 });
 child.stderr.on('data', data => { stderr.write(data); capture.write(data); });
 child.once('error', failure => { spawnError = failure; });
 const closed = new Promise((resolve, reject) => child.once('close', async (code, signal) => {
  children.delete(child);
  try {
   const exit = { code, signal, tail: stderr.end() };
   onExit?.({ ...exit, error });
   await capture.close();
   resolve(exit);
  } catch (error) { reject(error); }
 }));
 // A write failure must also reach the worker after it has announced readiness.
 void closed.catch(() => {});
 const exit = await Promise.race([announced, closed]);
 if (!ready) {
  const { code, signal, tail } = exit;
  const exitCode = code || (signal ? 128 + (signalNumbers[signal] ?? 0) : 1);
  const cause = spawnError ? `Could not start the launcher (${spawnError.code ?? 'spawn failed'}).` : error?.message || stderr.firstLine() || output.trim();
  const message = devRecovery(launcherFailure(code ?? exitCode, signal, tail, cause));
  throw new LaunchFailure(exitCode, message, error && { ...error, message });
 }
 return { ready, pid: child.pid, closed };
}
