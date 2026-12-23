import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, readdir, readlink, realpath, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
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

const gitDir = directory => `--git-dir=${join(directory, '.git')}`;
async function headOf(directory) {
 const info = await lstat(directory);
 if (!info.isDirectory() || info.uid !== process.getuid() || !(await lstat(join(directory, '.git'))).isDirectory()) {
  throw Error('The Business harness folder is unsafe.');
 }
 return (await git(directory, gitDir(directory), 'rev-parse', '--verify', 'HEAD')).stdout.trim();
}

// Read the approved tree directly. Git status can trust index flags or miss
// ignored additions. Both the executable bits and the bytes must match.
export async function verifyHarness(directory, revision) {
 if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Invalid Business harness pin.');
 if (await headOf(directory) !== revision) throw Error('The Business harness commit differs from its pin.');
 const { stdout: tree } = await git(directory, gitDir(directory), 'ls-tree', '-rz', revision);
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
 // The harness itself is missing when an update was cut off as it was being replaced.
 const real = path => realpath(path).catch(error => { if (error.code === 'ENOENT') return path; throw error; });
 if (!info.isSymbolicLink() || await real(resolve(folder, await readlink(pack))) !== await real(harness)) {
  throw Error('Move the existing company pack aside so the background helper can use the approved harness.');
 }
}

// Which of these approved harnesses is installed, unchanged; undefined when none is.
export async function installedHarness(folder, revisions) {
 const target = harnessPath(folder);
 try { await lstat(target); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
 const revision = await headOf(target);
 if (!revisions.has(revision)) throw Error('The Business harness commit differs from its pin.');
 await verifyHarness(target, revision);
 return revision;
}

// A verified copy beside the installed harness, ready to take its place. A run
// that was cut off left its own copy behind: the next one clears it.
const stagingName = /^harness-[A-Za-z0-9]{6}(-old)?$/;
export async function stageHarness(folder, revision) {
 const base = join(folder, '.rer');
 await privateDirectory(base);
 for (const name of await readdir(base)) if (stagingName.test(name)) await rm(join(base, name), { recursive: true, force: true });
 const staging = await mkdtemp(join(base, 'harness-'));
 try {
  await git(staging, 'init', '-q');
  await git(staging, 'fetch', '-q', '--depth=1', repository, revision);
  await git(staging, 'checkout', '-q', '--detach', revision);
  await verifyHarness(staging, revision);
  return staging;
 } catch {
  await rm(staging, { recursive: true, force: true });
  throw Error('Could not install the Business harness at the approved release. Check the Git connection and run the same command again.');
 }
}

export async function placeHarness(folder, staging) {
 const target = harnessPath(folder), old = `${staging}-old`;
 await rename(target, old).catch(error => { if (error.code !== 'ENOENT') throw error; });
 await rename(staging, target);
 await rm(old, { recursive: true, force: true });
}

export async function installHarness(folder, revision) {
 const target = harnessPath(folder);
 if (!await installedHarness(folder, new Set([revision]))) await placeHarness(folder, await stageHarness(folder, revision));
 await verifyPack(folder, target);
 return target;
}
