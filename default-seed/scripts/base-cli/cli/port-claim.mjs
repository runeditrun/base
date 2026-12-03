// Claim files beside the server registry. A port a setup or launch chooses is
// claimed here, so two started at once never choose the same port: each checks
// that nothing listens, and only one of them can claim what it found.
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ownStart, processInfo, replaced } from '../modules/job-queue/processes.mjs';
import { serversDirectory } from './server-registry.mjs';

async function readJson(path) { try { return JSON.parse(await readFile(path, 'utf8')); } catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return undefined; throw error; } }

// A holder is live while its process runs and was not replaced by another with its PID.
export async function liveHolder(holder) {
 if (!holder?.pid) return false;
 const current = await processInfo(holder.pid);
 return Boolean(current && !current.zombie && !replaced(holder, current));
}

// A claim file is written to a private file first and hard-linked into place,
// so it appears complete or not at all: a process finding it never reads a
// half-written claim as a dead one and removes it. False when one is there.
export async function linkClaim(path, record) {
 const written = `${path}.${process.pid}`;
 await writeFile(written, JSON.stringify(record), { mode: 0o600 });
 try {
  await link(written, path);
  return true;
 } catch (error) { if (error.code !== 'EEXIST') throw error; return false; }
 finally { await rm(written, { force: true }); }
}

// A chosen port stays claimed while the process that chose it lives (or until
// it releases the claim); a claim whose process ended is taken over.
export async function claimPort(port, env = process.env) {
 const directory = join(serversDirectory(env), 'launches', 'ports'), path = join(directory, `${port}.json`);
 await mkdir(directory, { recursive: true, mode: 0o700 });
 const start = process.platform === 'linux' ? (await processInfo(process.pid)).start : ownStart;
 for (let attempt = 0; attempt < 2; attempt++) {
  if (await linkClaim(path, { pid: process.pid, start })) return { release: async () => { if ((await readJson(path))?.pid === process.pid) await rm(path, { force: true }); } };
  if (await liveHolder(await readJson(path))) return undefined;
  await rm(path, { force: true });
 }
 return undefined;
}
