import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { refuse } from './errors.mjs';

const oid = /^[a-f0-9]{40}$/;
const ownerState = part => /^\.rer$/i.test(part);
const privatePart = part => /^\.git$/i.test(part) || ownerState(part);
const safePart = part => part && part !== '.' && part !== '..' && !privatePart(part) && !/[\\\u0000-\u001f\u007f]/.test(part);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const absent = error => { if (error.code !== 'ENOENT') throw error; };
const info = path => lstat(path).catch(absent);
const regular = entry => entry?.isFile() && entry.nlink === 1;
const unsupported = () => refuse('Isolated deploy needs an ordinary Git checkout with regular tracked files and readable Git data.');

async function directory(path) {
 if (!(await info(path))?.isDirectory()) throw unsupported();
}

async function openRegular(path, before, changed = unsupported) {
 if (!regular(before)) throw changed();
 const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
 try {
  const entry = await handle.stat();
  if (!regular(entry) || entry.ino !== before.ino || entry.dev !== before.dev || entry.size !== before.size) throw changed();
  return handle;
 } catch (error) {
  await handle.close();
  throw error;
 }
}

async function metadata(path, maxBytes, optional = false) {
 const before = await info(path);
 if (!before && optional) return;
 if (!before || before.size > maxBytes) throw unsupported();
 const handle = await openRegular(path, before);
 try { return await handle.readFile(); }
 finally { await handle.close(); }
}

async function checkout(root) {
 const start = await realpath(root);
 if (start.split(sep).some(ownerState)) throw unsupported();
 for (let path = start; ; path = dirname(path)) {
  const marker = await info(join(path, '.git'));
  if (marker) {
   const prefix = relative(path, start);
   if (!marker.isDirectory() || (prefix && !prefix.split(sep).every(safePart))) throw unsupported();
   return { root: path, prefix };
  }
  if (path === dirname(path)) throw unsupported();
 }
}

async function head(gitDir) {
 const value = utf8.decode(await metadata(join(gitDir, 'HEAD'), 4096)).trimEnd();
 if (oid.test(value)) return value;
 const ref = /^ref: (refs\/.+)$/.exec(value)?.[1];
 if (!ref || !ref.split('/').every(safePart)) throw unsupported();
 let parent = gitDir;
 for (const part of ref.split('/').slice(0, -1)) {
  parent = join(parent, part);
  const entry = await info(parent);
  if (!entry) break;
  if (!entry.isDirectory()) throw unsupported();
 }
 const loose = await metadata(join(gitDir, ref), 4096, true);
 if (loose) {
  const sha = utf8.decode(loose).trimEnd();
  if (oid.test(sha)) return sha;
  throw unsupported();
 }
 const packed = await metadata(join(gitDir, 'packed-refs'), 8 * 1024 * 1024, true);
 for (const line of utf8.decode(packed).split('\n')) {
  if (line.slice(41) === ref && line[40] === ' ' && oid.test(line.slice(0, 40))) return line.slice(0, 40);
 }
 throw unsupported();
}

async function objectLinks(source, destination, name) {
 for (const file of await readdir(source)) {
  if (!name.test(file)) continue;
  const path = join(source, file);
  if (!regular(await info(path))) throw unsupported();
  await symlink(path, join(destination, file));
 }
}

// Git sees only a synthetic repository. Its loose objects and packs are links we
// make to checked files, and its alternates never refer to the checkout itself.
async function objectStores(source, destination, stores = new Set()) {
 if (stores.has(source)) return;
 if (stores.size >= 8 || basename(source) !== 'objects') throw unsupported();
 stores.add(source);
 let path = sep;
 for (const part of source.split(sep).filter(Boolean)) {
  if (ownerState(part)) throw unsupported();
  path = join(path, part);
  await directory(path);
 }
 await mkdir(destination);
 for (const name of await readdir(source)) {
  const loose = /^[a-f0-9]{2}$/.test(name);
  if (!loose && name !== 'pack') continue;
  const from = join(source, name), to = join(destination, name);
  await directory(from);
  await mkdir(to);
  await objectLinks(from, to, loose ? /^[a-f0-9]{38}$/ : /^pack-[a-f0-9]{40}\.(?:pack|idx|rev)$/);
 }
 const sourceInfo = await info(join(source, 'info'));
 if (!sourceInfo) return;
 if (!sourceInfo.isDirectory()) throw unsupported();
 const alternatives = await metadata(join(source, 'info', 'alternates'), 16384, true);
 const linked = [];
 for (const entry of utf8.decode(alternatives).split('\n').filter(Boolean)) {
  if (/[\u0000-\u001f\u007f]/.test(entry)) throw unsupported();
  const target = join(dirname(destination), `alternate-${stores.size}`);
  const next = resolve(source, entry);
  if (stores.has(next)) continue;
  await objectStores(next, target, stores);
  linked.push(target);
 }
 if (linked.length) {
  await mkdir(join(destination, 'info'));
  await writeFile(join(destination, 'info', 'alternates'), linked.join('\n') + '\n');
 }
}

export async function withIsolatedGit(root, operation, { withIndex = false } = {}) {
 const actual = await checkout(root);
 const gitDir = join(actual.root, '.git');
 const sha = await head(gitDir);
 const scratch = await mkdtemp(join(await realpath(tmpdir()), 'rer-revision-'));
 try {
  const prepared = await Promise.allSettled([
   writeFile(join(scratch, 'HEAD'), sha + '\n'),
   mkdir(join(scratch, 'refs')),
   objectStores(join(gitDir, 'objects'), join(scratch, 'objects')),
   withIndex && metadata(join(gitDir, 'index'), 16 * 1024 * 1024).then(bytes => writeFile(join(scratch, 'index'), bytes)),
  ]);
  const failure = prepared.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  const git = (args, { signal, limit = 8 * 1024 * 1024, input } = {}) => new Promise((done, fail) => {
   const child = execFile('/usr/bin/git', ['--git-dir', scratch, '--no-replace-objects', ...args], {
    cwd: scratch, encoding: 'buffer', maxBuffer: limit, timeout: 60_000, signal,
    env: { PATH: '/usr/bin:/bin', HOME: scratch, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
     GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' },
   }, (error, stdout) => error ? fail(unsupported()) : done(stdout));
   child.stdin.on('error', () => {});
   child.stdin.end(input);
  });
  return await operation({ ...actual, sha, git });
 } finally { await rm(scratch, { recursive: true, force: true }); }
}

const records = bytes => utf8.decode(bytes).split('\0').filter(Boolean);
const workingChange = path => refuse(`Isolated deploy builds committed source. Commit or restore the tracked path ${JSON.stringify(path)} before deploying.`);

async function checkWorkingFile(root, path, mode, id, size, checkedDirectories) {
 const parts = path.split('/');
 if (!parts.every(safePart)) throw unsupported();
 const name = parts.pop();
 let parent = root;
 for (const part of parts) {
  parent = join(parent, part);
  if (checkedDirectories.has(parent)) continue;
  if (!(await info(parent))?.isDirectory()) throw workingChange(path);
  checkedDirectories.add(parent);
 }
 const target = join(parent, name), before = await info(target);
 if (!regular(before) || before.size !== size || Boolean(before.mode & 0o100) !== (mode === '100755')) throw workingChange(path);
 const handle = await openRegular(target, before, () => workingChange(path));
 try {
  const hash = createHash('sha1').update(`blob ${size}\0`);
  for await (const data of handle.createReadStream({ autoClose: false })) hash.update(data);
  const after = await handle.stat();
  if (after.size !== size || after.mtimeMs !== before.mtimeMs || hash.digest('hex') !== id) throw workingChange(path);
 } finally { await handle.close(); }
}

export async function isolatedRevision(root) {
 return withIsolatedGit(root, async ({ root: top, sha, git }) => {
  const [commitBytes, treeBytes, indexBytes] = await Promise.all([
   git(['rev-parse', '--verify', 'HEAD^{commit}'], { limit: 128 }),
   git(['rev-parse', '--verify', 'HEAD^{tree}'], { limit: 128 }),
   git(['ls-files', '--stage', '-z']),
  ]);
  const tree = utf8.decode(treeBytes).trimEnd();
  if (utf8.decode(commitBytes).trimEnd() !== sha || !oid.test(tree)) throw unsupported();
  const index = new Set(records(indexBytes));
  const tracked = records(await git(['ls-tree', '-rlz', '--full-tree', tree])).map(line => {
   const tab = line.indexOf('\t'), path = line.slice(tab + 1);
   const entry = /^(100644|100755) blob ([a-f0-9]{40}) +([0-9]+)$/.exec(line.slice(0, tab));
   if (!entry || tab < 0) throw unsupported();
   const [, mode, id, length] = entry;
   if (!index.delete(`${mode} ${id} 0\t${path}`)) throw workingChange(path);
   return { path, mode, id, size: Number(length) };
  });
  if (index.size) throw refuse('Isolated deploy builds committed source. Commit or restore the staged changes before deploying.');
  const checkedDirectories = new Set();
  for (const { path, mode, id, size } of tracked) await checkWorkingFile(top, path, mode, id, size, checkedDirectories);
  return { sha, tree };
 }, { withIndex: true });
}
