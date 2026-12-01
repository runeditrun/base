// Run the pinned dispatcher's public verbs as children, reading its --json
// events: install and setup to completion, and dev until its `ready` event.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { LaunchFailure } from './failure.mjs';
import { captureFile } from './capture.mjs';
import { waitingLine } from '../../modules/job-queue/waiting.mjs';

function events(line) { try { const value = JSON.parse(line); return value && typeof value === 'object' ? value : undefined; } catch { return undefined; } }

// What a child's JSON event means for the person waiting. A job-queue wait
// names the job it waits behind; a server-load or local-state wait has its own line.
export function waitingNote(event) {
 if (event.event === 'migration-retry') return event.message;
 if (event.event === 'waiting') return event.phase ? event.message : waitingLine(event);
 if (event.event === 'node-selection') return event.message;
 if (event.event === 'port') return `using port ${event.port}`;
 return undefined;
}

// A pin from before 0.2.151 names `rer setup --port N` as its port recovery,
// which fails on a seed with required setup fields; `rer dev --port N` moves the
// checkout through this launcher on every pin.
const devRecovery = text => text.replace(/rer setup --port (\d+|PORT)/g, 'rer dev --port $1');

export function failureFrom(code, error, output) {
 const message = devRecovery(error?.message ?? (output.trim().split('\n').slice(-5).join('\n') || `The command stopped with exit ${code}.`));
 return new LaunchFailure(code || 1, message, error && { ...error, message });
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
 const child = spawn(process.execPath, [entry, ...args, '--json', '--non-interactive'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
 own(children, child, signal);
 let error, output = '';
 const tell = oncePerWait(note);
 const lines = createInterface({ input: child.stdout });
 lines.on('line', line => { const event = events(line); if (event?.event === 'error') error = event; if (event) tell(event); log(line); });
 child.stderr.on('data', data => { output = (output + data).slice(-8192); log(String(data).trimEnd()); });
 const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (exit, signal) => resolve(exit ?? (signal ? 128 : 1))); });
 children.delete(child);
 if (code !== 0) throw failureFrom(code, error, output);
}

// Keep the worker as the capture owner for the server's whole lifetime. Raw
// output is parsed in memory; only redacted bytes reach either captured log.
export async function startServer(entry, args, { root, env, logPath, children, signal, note = () => {} }) {
 signal?.throwIfAborted();
 const capture = await captureFile(root, logPath);
 let child;
 try { child = spawn(process.execPath, [entry, 'dev', ...args, '--json'], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
 catch (error) { await capture.close(); throw error; }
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
  if (event?.event === 'moved') note(`moved this checkout from ${event.from} to ${event.to}; its data is kept`);
  if (event?.event === 'port' && event.busyPort) note(`port ${event.busyPort} is in use, so this run serves on ${event.url}; the checkout keeps port ${event.busyPort}`);
  // Dev's own preparation (migrations, the first build) waits in the job queue too.
  if (event?.event === 'waiting' || event?.event === 'migration-retry') tell(event);
  if (!event) output = (output + line + '\n').slice(-8192);
 });
 child.stderr.on('data', data => { output = (output + data).slice(-8192); capture.write(data); });
 child.once('error', failure => { spawnError = failure; });
 const closed = new Promise((resolve, reject) => child.once('close', async (code, name) => {
  children.delete(child);
  try { await capture.close(); resolve(code ?? (name ? 128 : 1)); } catch (error) { reject(error); }
 }));
 // A write failure must also reach the worker after it has announced readiness.
 void closed.catch(() => {});
 const exit = await Promise.race([announced, closed]);
 if (!ready) throw failureFrom(exit, error, spawnError ? `rer could not run in ${root}: ${spawnError.code ?? spawnError.message}.` : output);
 return { ready, pid: child.pid, closed };
}
