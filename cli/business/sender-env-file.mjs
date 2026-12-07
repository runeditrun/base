import { constants } from 'node:fs';
import { link, lstat, mkdir, open, rename, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { readDeployEnvFile } from '../../modules/deploy-kit/env-file.mjs';
import { senderEnvContents } from './sender-env-values.mjs';

// Only fixed local diagnostics cross the command boundary. OS and parser errors can contain a path or a credential.
export class SenderEnvFileError extends Error {}
const refuse = message => { throw new SenderEnvFileError(message); };
const changed = () => refuse('The sender env file or its directory changed during the handoff.');
const lockSuffix = '.rer-mail.lock';
const sameFile = (left, right) => left?.dev === right?.dev && left?.ino === right?.ino;
const stat = path => lstat(path, { bigint: true });
async function optionalStat(path) {
 try { return await stat(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function checkFile(info) {
 if (!info.isFile() || info.uid !== BigInt(process.getuid()) || info.nlink !== 1n || (info.mode & 0o7777n) !== 0o600n)
  refuse('Use an owned, single-link regular sender env file with mode 0600.');
}

async function trustedDirectory(path) {
 // macOS owns these two system aliases. Walk the physical path, rejecting other symlink ancestors.
 const directory = process.platform === 'darwin' ? path.replace(/^\/(var|tmp)(?=\/|$)/, '/private/$1') : path;
 const uid = BigInt(process.getuid());
 let current = '/', info;
 for (const part of directory.split('/')) {
  current = join(current, part);
  info = await stat(current);
  const stickyAncestor = current !== directory && info.uid === 0n && Boolean(info.mode & 0o1000n);
  if (!info.isDirectory() || (info.uid !== uid && info.uid !== 0n) || ((info.mode & 0o022n) && !stickyAncestor))
   refuse('Use a trusted directory for the sender env file, with no symlinks or writable shared parents.');
 }
 if (info.uid !== uid || (info.mode & 0o300n) !== 0o300n)
  refuse('Use an existing writable directory you own for the sender env file.');
 return { directory, info };
}

/** Reserve the destination before mail.sender can replace a live key. The private lock directory holds
 * the staging file through installation. A crash leaves the directory in place for explicit recovery. */
export async function prepareSenderEnvFile(path) {
 let folder, lockPath, lockInfo, stage, stagePath, stageVersion, published = false, closed = false;
 async function close() {
  if (closed) return;
  closed = true;
  try {
   if (lockInfo && sameFile(lockInfo, await optionalStat(lockPath))) {
    if (stage && !published && sameFile(await optionalStat(stagePath), await stage.stat({ bigint: true })))
     await unlink(stagePath);
    await rmdir(lockPath);
   }
  } catch { refuse('Could not remove the private sender env-file lock.'); }
  finally { await Promise.all([folder?.close(), stage?.close()]).catch(() => refuse('Could not close the private sender env file.')); }
 }
 try {
  if (typeof process.getuid !== 'function') refuse('The sender env file requires a filesystem with POSIX ownership and permissions.');
  if (typeof path !== 'string' || !path.trim() || /[\x00-\x1f\x7f]/.test(path) || path.endsWith('/') ||
   ['.', '..'].includes(basename(path)) || basename(path).toLowerCase().endsWith(lockSuffix)) refuse('Give --env-file a regular file destination.');
  const resolved = resolve(path);
  const { directory, info } = await trustedDirectory(dirname(resolved));
  const target = join(directory, basename(resolved));
  folder = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  if (!sameFile(await folder.stat({ bigint: true }), info)) changed();
  lockPath = target + lockSuffix;
  try { await mkdir(lockPath, { mode: 0o700 }); }
  catch (error) {
   if (error.code === 'EEXIST') refuse('The sender env file is locked. If a handoff was interrupted, confirm it has stopped before removing the sibling .rer-mail.lock directory and its private staging file.');
   throw error;
  }
  lockInfo = await stat(lockPath);
  if (!lockInfo.isDirectory() || lockInfo.uid !== info.uid || (lockInfo.mode & 0o7777n) !== 0o700n)
   refuse('Could not create a private sender env-file lock directory.');
  stagePath = join(lockPath, 'sender.env');
  stage = await open(stagePath, 'ax+', 0o600);
  await stage.chmod(0o600);
  const before = await optionalStat(target);
  let original = '';
  if (before) {
   checkFile(before);
   const file = await open(target, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
   try {
    if (!sameFile(await file.stat({ bigint: true }), before)) changed();
    original = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.readFile());
   } finally { await file.close(); }
   if (original.includes('\0')) refuse('The sender env file must contain valid deploy NAME=VALUE lines.');
   await stage.writeFile(original);
   try { await readDeployEnvFile(lockPath, basename(stagePath)); }
   catch { refuse('The sender env file must contain valid deploy NAME=VALUE lines with no duplicate or refused settings.'); }
  }
  async function checkCurrent() {
   const lock = await stat(lockPath);
   if (!sameFile((await trustedDirectory(directory)).info, info) || !sameFile(lock, lockInfo) || lock.mode !== lockInfo.mode || lock.uid !== lockInfo.uid) changed();
   const staging = await optionalStat(stagePath);
   if (!sameFile(staging, stageVersion) || staging?.ctimeNs !== stageVersion.ctimeNs || staging.size !== stageVersion.size) changed();
   checkFile(staging);
   const current = await optionalStat(target);
   if (!sameFile(current, before) || current?.ctimeNs !== before?.ctimeNs) changed();
   if (current) checkFile(current);
  }
  stageVersion = await stage.stat({ bigint: true });
  await stage.sync();
  await folder.sync();
  await checkCurrent();
  return { close, async install(data) {
   try {
    if (closed || published) changed();
    const { text, names } = senderEnvContents(original, data);
    await checkCurrent();
    await stage.truncate(0);
    await stage.appendFile(text);
    stageVersion = await stage.stat({ bigint: true });
    await stage.sync();
    await checkCurrent();
    if (before) await rename(stagePath, target);
    else {
     // link refuses a concurrent creator; rename would silently overwrite their newly created file.
     await link(stagePath, target);
     await unlink(stagePath);
    }
    published = true;
    await folder.sync();
    return names;
   } catch { refuse('Could not install the sender response in the private env file.'); }
  } };
 } catch (error) {
  await close();
  if (error instanceof SenderEnvFileError) throw error;
  refuse('Could not prepare the sender env file. Check its directory, ownership, permissions and available space.');
 }
}
