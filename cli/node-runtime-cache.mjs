import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { missing } from './errors.mjs';
import { rerHome } from './rer-home.mjs';

export const nodeCache = () => join(rerHome(), 'node');
export const runtimeName = version => `node-v${version}-${process.platform}-${process.arch}`;
export const runtimeBinary = directory => join(directory, ...(process.platform === 'win32' ? ['node.exe'] : ['bin', 'node']));
export const shellQuote = value => `'${String(value).replaceAll("'", "'\\''")}'`;

// As root, tar gives files the owner and modes their archive names (the official Node archive: user 1000) instead of
// this user's own, so rer would refuse the copy it just verified. With these root unpacks as any other user does.
// GNU, BSD and BusyBox tar all take them.
export const unpackAsThisUser = ['-o', '--no-same-permissions'];

export async function binaryDigest(path) {
 const hash = createHash('sha256');
 for await (const chunk of createReadStream(path)) hash.update(chunk);
 return hash.digest('hex');
}
/** Throws unless PATH is this user's own real folder (or file) that nobody else can write; the error names the check that
 * failed and what cures that place where it is. */
export async function owned(path, directory) {
 const stat = await lstat(path).catch(error => { throw error.code === 'ENOENT' ? Error(`${path} is missing`) : error; });
 const uid = process.getuid?.() ?? stat.uid;
 const newHome = 'set RER_HOME to a new, empty folder of your own';
 const [reason, cure] = stat.isSymbolicLink() ? ['is a link', `Move the link aside, or ${newHome}`]
  : !(directory ? stat.isDirectory() : stat.isFile()) ? [`is not a ${directory ? 'folder' : 'regular file'}`, `Move it aside, or ${newHome}`]
  : stat.uid !== uid ? [`belongs to user ${stat.uid}, and this is user ${uid}`, stat.uid ? `Run rer as user ${stat.uid}, or ${newHome}` : `Take it back with: sudo chown -R ${uid} ${shellQuote(path)}`]
  : stat.mode & 0o022 ? [`can be written by other users (mode ${(stat.mode & 0o777).toString(8)})`, `Run: chmod go-w ${shellQuote(path)}`] : [];
 if (reason) throw Object.assign(Error(`${path} ${reason}`), { path, cure });
}
/** HOME's folder NAME for fetched runtimes, made when absent. */
export async function prepareCache(home, name) {
 const cache = join(home, name);
 for (const path of [home, cache]) {
  await mkdir(path, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  try { await owned(path, true); } catch (error) { throw refusedCache(name, error); }
 }
 return cache;
}
export const prepareNodeCache = () => prepareCache(rerHome(), 'node');
/** rer's refusal of its cached NAME, with the check ERROR names and a step that works. A COPY at fault is moved aside and
 * fetched again; a folder above it would fail the next copy too, so that folder's own cure is given. */
export function refusedCache(name, error, copy) {
 const tool = name === 'node' ? 'Node' : name;
 if (!copy || (error.path && copy.startsWith(error.path + sep))) return missing(`rer cannot use its ${tool} cache: ${error.message}. ${error.cure ?? 'Correct that folder'}. Then run the same rer command again.`);
 return missing(`rer refused its cached ${tool}: ${error.message}. Move that copy aside with: mv ${shellQuote(copy)} ${shellQuote(`${copy}.quarantine-${Date.now()}`)}. Then run the same rer command again: it fetches and verifies a new one.`);
}
/** VERIFY's answer for the cached COPY of NAME, or undefined when there is none or this user's own copy is cut off or
 * changed: the locked fetch then replaces it. A copy or folder that is a link, another user's or open to other writers
 * is refused, and stays as it is. */
export async function cachedCopy(name, copy, verify) {
 try { return await verify(); }
 catch (error) { if (error.path && error.code !== 'ENOENT') throw refusedCache(name, error, copy); }
}
/** Puts the release EXTRACTED at COPY, in place of one that CACHED does not vouch for. */
export async function placeCopy(extracted, copy, cached) {
 try { return await rename(extracted, copy); }
 catch (error) { if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error; }
 if (await cached()) return;
 const aside = `${copy}.quarantine-${Date.now()}`;
 await rename(copy, aside);
 await rename(extracted, copy);
 await rm(aside, { recursive: true, force: true }).catch(() => {});
}
export const cachedRuntime = version => cachedCopy('node', join(nodeCache(), runtimeName(version)), () => verifiedRuntime(rerHome(), version));
/** The receipt rer wrote beside a verified copy; empty when it is not readable JSON, so every check on it fails. */
export async function receiptOf(path) {
 const text = await readFile(path, 'utf8');
 try { return JSON.parse(text) ?? {}; } catch { return {}; }
}
/** The binary of the Node release rer verified into HOME's cache (this user's own, with a receipt that still matches
 * the binary); throws when anything about it does not hold. Another rer home's copy is reused only on these terms. */
export async function verifiedRuntime(home, version) {
 const cache = join(home, 'node'), directory = join(cache, runtimeName(version));
 await owned(home, true); await owned(cache, true); await owned(directory, true);
 const binary = runtimeBinary(directory), receipt = join(directory, '.rer-verified.json');
 if (process.platform !== 'win32') await owned(join(directory, 'bin'), true);
 await owned(binary, false); await owned(receipt, false);
 const record = await receiptOf(receipt);
 if (record.version !== version || !/^[a-f0-9]{64}$/.test(record.releaseSha256)) throw Error(`${receipt} is not rer's receipt for Node ${version}`);
 if (record.binarySha256 !== await binaryDigest(binary)) throw Error(`${binary} is not the file rer verified (its SHA-256 differs from the receipt)`);
 return binary;
}
export async function recordRuntime(directory, version, releaseSha256) {
 await writeFile(join(directory, '.rer-verified.json'), JSON.stringify({ version, releaseSha256, binarySha256: await binaryDigest(runtimeBinary(directory)) }) + '\n', { flag: 'wx', mode: 0o600 });
}

// Housekeeping for a runtime whose receipt and binary have just verified. Its
// quarantined predecessors (renamed aside by the recovery message below) are
// stale, and Node's C++ headers in include/ are read by nothing rer runs: the
// seeds' lockfiles hold no package that builds native code. Both cost disk on
// every Node pin, so they go. A failure here never blocks the command; doctor
// reports whatever is left.
export const quarantinePrefix = version => runtimeName(version) + '.quarantine-';
export async function tidyRuntime(version) {
 const directory = join(nodeCache(), runtimeName(version));
 const removable = async path => {
  const info = await lstat(path).catch(() => undefined);
  return info?.isDirectory() && !info.isSymbolicLink() && (!process.getuid || info.uid === process.getuid());
 };
 try {
  for (const entry of await readdir(nodeCache())) {
   if (entry.startsWith(quarantinePrefix(version)) && await removable(join(nodeCache(), entry))) await rm(join(nodeCache(), entry), { recursive: true, force: true });
  }
  if (await removable(join(directory, 'include'))) await rm(join(directory, 'include'), { recursive: true, force: true });
 } catch {}
}
