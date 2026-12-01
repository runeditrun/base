// Per-checkout launch state, private to the account, beside the server
// registry: <servers>/launches/<name>-<hash>/
//   worker.json   the preparing worker (PID, start time, token) while it runs
//   events-<token>.jsonl  what that worker has done, one JSON event per line
//   install.json  whether an install this launcher started has finished
//   setup.json    whether a setup this launcher started has finished
//   launch.log    the worker's private log (child output)
//   server.log    the private log of the server rer started
//   server.json   that server's PID and start time, and the process rer spawned
//   stop.json     when rer dev --stop last ran: a launch requested before it stops
//   pin-install.json  the process installing the checkout's pinned rer package
import { appendFile, link, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ownStart, processInfo, replaced } from '../../modules/job-queue/processes.mjs';
import { serversDirectory } from '../registry.mjs';
import { launchRedaction } from './capture.mjs';

import { launchPath } from '../../cli/checkout-preparation.mjs';
export { launchPath };

export async function launchDirectory(checkout, env = process.env) {
 const directory = launchPath(checkout, env);
 await mkdir(directory, { recursive: true, mode: 0o700 });
 return directory;
}

async function readJson(path) { try { return JSON.parse(await readFile(path, 'utf8')); } catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return undefined; throw error; } }

async function live(holder) {
 if (!holder?.pid) return false;
 const current = await processInfo(holder.pid);
 return Boolean(current && !current.zombie && !replaced(holder, current));
}

export async function liveWorker(directory) {
 const holder = await readWorker(directory);
 return await live(holder) ? holder : undefined;
}
export const readWorker = directory => readJson(join(directory, 'worker.json'));

// A claim file is written to a private file first and hard-linked into place,
// so it appears complete or not at all: a process finding it never reads a
// half-written claim as a dead one and removes it. False when one is there.
async function linkClaim(path, record) {
 const written = `${path}.${process.pid}`;
 await writeFile(written, JSON.stringify(record), { mode: 0o600 });
 try {
  await link(written, path);
  return true;
 } catch (error) { if (error.code !== 'EEXIST') throw error; return false; }
 finally { await rm(written, { force: true }); }
}

// A port chosen for a setup stays claimed while the process that chose it
// lives, so two launches preparing at once never pick the same port.
export async function claimPort(port, env = process.env) {
 const directory = join(serversDirectory(env), 'launches', 'ports'), path = join(directory, `${port}.json`);
 await mkdir(directory, { recursive: true, mode: 0o700 });
 const start = process.platform === 'linux' ? (await processInfo(process.pid)).start : ownStart;
 for (let attempt = 0; attempt < 2; attempt++) {
  if (await linkClaim(path, { pid: process.pid, start })) return { release: async () => { if ((await readJson(path))?.pid === process.pid) await rm(path, { force: true }); } };
  if (await live(await readJson(path))) return undefined;
  await rm(path, { force: true });
 }
 return undefined;
}

// One pinned-package install per checkout at a time: two verbs started at once
// after a pin change share it. claimPinInstall resolves to a release function
// once this process holds the claim; both wait (onWait once) while another
// live process holds it.
const pinInstallPath = (checkout, env) => join(launchPath(checkout, env), 'pin-install.json');
const pause = () => new Promise(resolveWait => setTimeout(resolveWait, 200));

export async function claimPinInstall(checkout, { env = process.env, signal, onWait } = {}) {
 await launchDirectory(checkout, env);
 const path = pinInstallPath(checkout, env);
 const start = process.platform === 'linux' ? (await processInfo(process.pid)).start : ownStart;
 for (let waited = false; ; ) {
  signal?.throwIfAborted();
  if (await linkClaim(path, { pid: process.pid, start })) return async () => { if ((await readJson(path))?.pid === process.pid) await rm(path, { force: true }); };
  const holder = await readJson(path);
  if (!await live(holder)) { await rm(path, { force: true }); continue; }
  if (!waited) { waited = true; onWait?.(holder.pid); }
  await pause();
 }
}

export async function settledPinInstall(checkout, { env = process.env, signal, onWait } = {}) {
 for (let waited = false; ; ) {
  signal?.throwIfAborted();
  const holder = await readJson(pinInstallPath(checkout, env));
  if (!await live(holder)) return;
  if (!waited) { waited = true; onWait?.(holder.pid); }
  await pause();
 }
}

// The worker claims the checkout's launch; a second worker started at the
// same moment finds the first and leaves.
export async function claimLaunch(directory, token, persona) {
 const path = join(directory, 'worker.json');
 for (let attempt = 0; attempt < 3; attempt++) {
  const { start, title: command } = await processInfo(process.pid), checkout = await realpath(process.cwd());
  if (await linkClaim(path, { token, persona, pid: process.pid, start, command, checkout, startedAt: Date.now(), events: `events-${token}.jsonl` })) {
   // A previous caller can still be reading its ready event when a different
   // persona takes the launch claim. Keep recent journals for those callers.
   const cutoff = Date.now() - 15 * 60_000;
   for (const entry of await readdir(directory)) {
    if (!/^events-.*\.jsonl$/.test(entry)) continue;
    const journal = join(directory, entry);
    if ((await stat(journal)).mtimeMs < cutoff) await rm(journal, { force: true });
   }
   return true;
  }
  if (await liveWorker(directory)) return false;
  await rm(path, { force: true });
 }
 return false;
}

export async function releaseLaunch(directory, token) {
 const holder = await readJson(join(directory, 'worker.json'));
 if (holder?.token === token) await rm(join(directory, 'worker.json'), { force: true });
}

export function eventLog(directory, token, root = process.cwd()) {
 const path = join(directory, `events-${token}.jsonl`);
 const redaction = launchRedaction(root);
 return { path, async write(event) { await redaction.refresh(); await appendFile(path, JSON.stringify(redaction.clean({ at: Date.now(), ...event })) + '\n', { mode: 0o600 }); } };
}

// { state: 'running' | 'done' | 'failed', ... } for the last install or setup
// this launcher ran. 'running' survives only a step whose process was killed.
const stepRecord = name => ({
 read: directory => readJson(join(directory, `${name}.json`)),
 write: (directory, record) => writeFile(join(directory, `${name}.json`), JSON.stringify({ ...record, at: Date.now() }), { mode: 0o600 }),
});
export const installState = stepRecord('install'), setupState = stepRecord('setup');

// Saved setup ports are held only while their launch worker or server lives.
// A stopped checkout keeps its settings without reserving a port indefinitely.
export async function savedPorts(checkout, env = process.env) {
 const launches = join(serversDirectory(env), 'launches'), own = launchPath(checkout, env);
 let entries = [];
 try { entries = await readdir(launches, { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 const ports = [];
 for (const entry of entries) {
  if (!entry.isDirectory() || join(launches, entry.name) === own) continue;
  const directory = join(launches, entry.name), port = (await setupState.read(directory))?.port;
  if (Number.isInteger(port) && (await liveWorker(directory) || await live(await serverRecord.read(directory)))) ports.push(port);
 }
 return ports;
}

// A stop asks every launch started before it to end. A worker reads this right
// after it claims the launch; a stop that ran before the claim found no worker
// to signal, so the worker ends itself here instead of starting anything.
export const stopRequest = {
 write: directory => writeFile(join(directory, 'stop.json'), JSON.stringify({ at: Date.now(), pid: process.pid }), { mode: 0o600 }),
 covers: async (directory, requestedAt) => ((await readJson(join(directory, 'stop.json')))?.at ?? -Infinity) >= requestedAt,
};

export const serverRecord = {
 read: directory => readJson(join(directory, 'server.json')),
 write: (directory, record) => writeFile(join(directory, 'server.json'), JSON.stringify(record), { mode: 0o600 }),
};
