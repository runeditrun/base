import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { missing } from './errors.mjs';
import { shellQuote, unpackAsThisUser } from './node-runtime-cache.mjs';
import { rerHome } from './rer-home.mjs';
import { named, withAcquisitionLock } from './runtime-acquisition.mjs';
import { npmRegistry } from './npm-registry.mjs';
import { downloadRuntimeFile, totalSeconds as limitSeconds } from './runtime-download.mjs';


// The project's pinned pnpm, provided the way rer provides its pinned Node:
// fetched once from the npm registry, its tarball checked against the
// registry's sha512 integrity before anything is extracted or run, and kept in
// rer's own cache (~/.rer/pnpm/pnpm-VERSION, or pnpm/ in rer's home). Only rer's own commands for the
// project put it on their PATH. The shim also serves an older pinned rer that
// still invokes pnpm by name.
export const pnpmCache = (env = process.env) => join(rerHome(env), 'pnpm');
const directoryOf = (version, env) => join(pnpmCache(env), `pnpm-${version}`);
const shim = (version, env) => join(directoryOf(version, env), 'shim');
const receipt = (version, env) => join(directoryOf(version, env), '.rer-verified.json');
const entry = (version, env) => join(directoryOf(version, env), 'bin', 'pnpm.cjs');
// The shim runs the verified entry beside it on the Node rer selected (RER_NODE_BINARY), else on the node a command's
// PATH names, as pnpm's own launcher does: a seed's build that hands its commands only PATH (Uptime's owner build)
// still reaches the pinned pnpm.
const pinnedShim = '#!/bin/sh\nhere=$(cd "$(dirname "$0")" && pwd)\nexec "${RER_NODE_BINARY:-node}" "$here/../bin/pnpm.cjs" "$@"\n';

async function digest(path, algorithm, encoding) {
 const hash = createHash(algorithm);
 for await (const chunk of createReadStream(path)) hash.update(chunk);
 return hash.digest(encoding);
}
async function owned(path, directory) {
 const stat = await lstat(path);
 if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile()) || (process.getuid && stat.uid !== process.getuid()) || (stat.mode & 0o022)) throw Error('Unsafe pnpm cache placement.');
}
async function prepareCache(env) {
 for (const path of [rerHome(env), pnpmCache(env)]) {
  await mkdir(path, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  try { await owned(path, true); } catch { throw missing(`The pnpm cache directory must be an owned, non-linked directory without group/other write access: ${path}. Correct its placement and permissions before retrying.`); }
 }
 return pnpmCache(env);
}

/** The verified cached pnpm's PATH directory, or undefined when none is cached. */
export async function cachedPnpm(version, env = process.env) {
 try { await lstat(directoryOf(version, env)); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
 try {
  for (const path of [rerHome(env), pnpmCache(env), directoryOf(version, env), shim(version, env)]) await owned(path, true);
  for (const path of [receipt(version, env), entry(version, env), join(shim(version, env), 'pnpm')]) await owned(path, false);
  const record = JSON.parse(await readFile(receipt(version, env), 'utf8'));
  if (record.version !== version || !/^sha512-/.test(record.integrity) || record.entrySha256 !== await digest(entry(version, env), 'sha256', 'hex')) throw Error('pnpm cache integrity mismatch.');
  return shim(version, env);
 } catch {
  throw missing(`The cached pnpm is unsafe or incomplete. Preserve it for inspection with: mv ${shellQuote(directoryOf(version, env))} ${shellQuote(directoryOf(version, env) + '.quarantine-' + Date.now())}. Then rerun the original rer command to fetch a verified release.`);
 }
}

// Existing cache entries may still contain a shim with the old host Node
// baked into it. Publish the new shim atomically before exposing it on PATH.
export async function preparePnpmShim(directory) {
 const path = join(directory, 'pnpm');
 if (await readFile(path, 'utf8') === pinnedShim) return;
 const temporary = await mkdtemp(join(directory, '.shim-'));
 try {
  const replacement = join(temporary, 'pnpm');
  await writeFile(replacement, pinnedShim, { mode: 0o700 });
  await rename(replacement, path);
 } finally { await rm(temporary, { recursive: true, force: true }); }
}

function extract(archive, directory, signal) {
 const child = spawn('tar', ['-xzf', archive, '-C', directory, ...unpackAsThisUser], { stdio: 'ignore', signal });
 return new Promise((resolve, reject) => {
  let failure;
  child.once('error', error => { failure = error; });
  child.once('close', code => code === 0 && !failure ? resolve() : reject(failure ?? Error('Verified pnpm release extraction failed.')));
 });
}

/** Fetch, verify and cache pnpm VERSION; returns its PATH directory. */
export async function downloadPnpm(version, cancellation, { root, env = process.env }) {
 const cache = await prepareCache(env);
 const waiting = holder => process.stderr.write(`Waiting for pnpm ${version}: another rer${holder ? ` (PID ${holder.pid})` : ''} is downloading it into ${cache}.\n`);
 return withAcquisitionLock(cache, `pnpm-${version}`, { signal: cancellation, waiting }, async () => {
 const ready = await cachedPnpm(version, env);
 if (ready) return ready;
 const temporary = await mkdtemp(join(cache, '.download-')), started = Date.now();
 const signal = AbortSignal.any([cancellation, AbortSignal.timeout(limitSeconds * 1000)].filter(Boolean));
 const fetchTo = (url, destination, limit) => downloadRuntimeFile(url, destination, limit, signal, env).catch(error => { throw named(error, url, signal, started, limitSeconds); });
 try {
  const metadata = join(temporary, 'release.json'), archive = join(temporary, 'pnpm.tgz');
  const registry = await npmRegistry(root, env);
  await fetchTo(new URL(`pnpm/${version}`, registry).href, metadata, 1024 * 1024);
  const release = JSON.parse(await readFile(metadata, 'utf8'));
  const integrity = release?.dist?.integrity;
  if (release?.version !== version || typeof integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) throw Error('The pnpm release integrity is missing.');
  const tarball = typeof release.dist.tarball === 'string' ? URL.parse(release.dist.tarball, registry) : undefined;
  if (!tarball || !['http:', 'https:'].includes(tarball.protocol) || tarball.username || tarball.password) throw Error('The pnpm release does not name an HTTP or HTTPS tarball.');
  await fetchTo(tarball.href, archive, 64 * 1024 * 1024);
  if (`sha512-${await digest(archive, 'sha512', 'base64')}` !== integrity) throw Error('pnpm release integrity verification failed; nothing was extracted or run.');
  // This is the first point at which any downloaded content can be run.
  await extract(archive, temporary, signal);
  const extracted = join(temporary, 'package');
  if (JSON.parse(await readFile(join(extracted, 'package.json'), 'utf8')).version !== version) throw Error('Verified pnpm release did not name the project pin.');
  await mkdir(join(extracted, 'shim'), { mode: 0o700 });
  await writeFile(join(extracted, 'shim', 'pnpm'), pinnedShim, { mode: 0o700 });
  await writeFile(join(extracted, '.rer-verified.json'), JSON.stringify({ version, integrity, entrySha256: await digest(join(extracted, 'bin', 'pnpm.cjs'), 'sha256', 'hex') }) + '\n', { flag: 'wx', mode: 0o600 });
  await chmod(extracted, 0o700);
  try { await rename(extracted, directoryOf(version, env)); }
  catch (error) { if (!['EEXIST', 'ENOTEMPTY'].includes(error.code) || !(await cachedPnpm(version, env))) throw error; }
  return shim(version, env);
 } finally { await rm(temporary, { recursive: true, force: true }); }
 });
}
