import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { privateDirectory } from './runtime.mjs';

const exec = promisify(execFile);
const repository = 'https://github.com/runeditrun/agent-harness.git';
export const harnessPath = folder => join(folder, '.rer', 'agent-harness');
const starterPath = 'starter/main.mjs';

function git(cwd, ...args) {
 return exec('git', ['--no-replace-objects', '-c', 'credential.helper=', '-c', 'core.hooksPath=/dev/null', ...args], {
  cwd, env: { HOME: homedir(), PATH: process.env.PATH, GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000, maxBuffer: 1_048_576,
 });
}

// Read the approved tree directly. Git status can trust index flags or miss
// ignored additions. Both the executable bits and the bytes must match.
export async function verifyHarness(directory, revision) {
 if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Invalid Business harness pin.');
 const info = await lstat(directory);
 if (!info.isDirectory() || info.uid !== process.getuid() || !(await lstat(join(directory, '.git'))).isDirectory()) {
  throw Error('The Business harness folder is unsafe.');
 }
 const gitDir = `--git-dir=${join(directory, '.git')}`;
 const { stdout: head } = await git(directory, gitDir, 'rev-parse', '--verify', 'HEAD');
 if (head.trim() !== revision) throw Error('The Business harness commit differs from its pin.');
 const { stdout: tree } = await git(directory, gitDir, 'ls-tree', '-rz', revision);
 const expected = new Map();
 for (const row of tree.split('\0').filter(Boolean)) {
  const record = /^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/s.exec(row);
  if (!record) throw Error('The approved Business harness must contain regular files.');
  const [, mode, digest, name] = record;
  expected.set(name, { mode, digest });
 }
 if (!expected.has(starterPath)) throw Error('The approved Business harness needs a starter file.');

 async function verifyDirectory(prefix = '') {
  for (const child of await readdir(join(directory, prefix), { withFileTypes: true })) {
   if (!prefix && child.name === '.git') continue;
   const name = prefix ? `${prefix}/${child.name}` : child.name;
   if (child.isDirectory()) { await verifyDirectory(name); continue; }
   const file = join(directory, name), entry = expected.get(name);
   if (!child.isFile() || !entry) throw Error('The Business harness contains an unapproved file.');
   const executable = Boolean((await lstat(file)).mode & 0o100);
   const data = await readFile(file);
   const digest = createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
   if (digest !== entry.digest || executable !== (entry.mode === '100755')) throw Error('The Business harness contains a changed file.');
   expected.delete(name);
  }
 }
 await verifyDirectory();
 if (expected.size) throw Error('The Business harness is missing an approved file.');
 return join(directory, starterPath);
}

export async function verifyPack(folder, harness) {
 const pack = join(folder, 'pack');
 let info;
 try { info = await lstat(pack); }
 catch (error) { if (error.code === 'ENOENT') return; throw error; }
 if (!info.isSymbolicLink() || await realpath(pack).catch(() => null) !== await realpath(harness)) {
  throw Error('Move the existing company pack aside so the background helper can use the approved harness.');
 }
}

export async function installHarness(folder, revision) {
 const base = join(folder, '.rer'), target = harnessPath(folder);
 await privateDirectory(base);
 const existing = await lstat(target).then(() => true, error => {
  if (error.code === 'ENOENT') return false;
  throw error;
 });
 if (existing) {
  await verifyHarness(target, revision);
 } else {
  const staging = await mkdtemp(join(base, 'harness-'));
  try {
   await git(staging, 'init', '-q');
   await git(staging, 'fetch', '-q', '--depth=1', repository, revision);
   await git(staging, 'checkout', '-q', '--detach', revision);
   await verifyHarness(staging, revision);
   await rename(staging, target);
  } catch {
   throw Error('Could not install the Business harness at the approved release. Check the Git connection and run join again.');
  } finally {
   await rm(staging, { recursive: true, force: true });
  }
 }
 await verifyPack(folder, target);
 return target;
}
