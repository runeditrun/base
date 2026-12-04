import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { agentKind } from '../../cli/business/device.mjs';

const exec = promisify(execFile);
const harness = 'https://github.com/runeditrun/agent-harness.git';

async function privateDirectory(path) {
 await mkdir(path, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
 const info = await lstat(path);
 if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
  throw Error(`Join needs a private directory owned by you: ${path}`);
 }
}

export async function companyFolder(id) {
 const root = join(homedir(), 'Run Edit Run');
 const folder = join(root, id);
 await privateDirectory(root);
 await privateDirectory(folder);
 return folder;
}

// A login agent uses the OS user's existing auth files. Capture only the
// executable, relevant auth directory, and non-secret launch environment.
export async function signedInAgent() {
 const path = (process.env.PATH ?? '').split(':').filter(isAbsolute);
 const env = { HOME: homedir(), PATH: [dirname(process.execPath), ...path, '/usr/local/bin', '/usr/bin', '/bin'].join(':') };
 for (const key of ['LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS']) {
  if (process.env[key]) env[key] = process.env[key];
 }
 const kinds = agentKind() === 'claude' ? ['claude', 'codex'] : ['codex', 'claude'];
 for (const kind of kinds) {
  const key = kind === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR';
  const agentEnv = { ...env, ...(process.env[key] ? { [key]: resolve(process.env[key]) } : {}) };
  for (const directory of path) {
   const bin = join(directory, kind);
   try {
    await access(bin, constants.X_OK);
    await exec(bin, kind === 'codex' ? ['login', 'status'] : ['auth', 'status'], { env: agentEnv, timeout: 10_000, maxBuffer: 65_536 });
    return { kind, bin, env: agentEnv };
   } catch { /* An absent or signed-out CLI cannot run the starter. */ }
  }
 }
 throw Error('Join needs Claude Code or Codex signed in as this user. Sign in to your agent, then run the same command again.');
}

export async function installHarness(folder, revision) {
 const base = join(folder, '.rer'), target = join(base, 'agent-harness');
 await privateDirectory(base);
 const git = (cwd, ...args) => exec('git', ['-c', 'credential.helper=', ...args], {
  cwd, env: { HOME: homedir(), PATH: process.env.PATH, GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000, maxBuffer: 65_536,
 });
 let info;
 try { info = await lstat(target); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 if (info) {
  if (!info.isDirectory() || info.uid !== process.getuid()) throw Error('The existing Business harness folder is unsafe.');
  const { stdout } = await git(target, 'rev-parse', 'HEAD').catch(() => ({ stdout: '' }));
  const status = await git(target, 'status', '--porcelain', '--untracked-files=all').catch(() => null);
  if (stdout.trim() !== revision || status?.stdout !== '') throw Error('The Business harness folder differs from the approved release. Move it aside before retrying join.');
  return target;
 }
 const staging = await mkdtemp(join(base, 'harness-'));
 try {
  await git(staging, 'init', '-q');
  await git(staging, 'fetch', '-q', '--depth=1', harness, revision);
  await git(staging, 'checkout', '-q', '--detach', revision);
  const { stdout } = await git(staging, 'rev-parse', 'HEAD');
  if (stdout.trim() !== revision) throw Error('The harness commit differs from its pin.');
  await access(join(staging, 'starter', 'main.mjs'), constants.R_OK);
  await rename(staging, target);
  return target;
 } catch {
  throw Error('Could not install the Business harness at the approved release. Check your Git connection and run the same join command again.');
 } finally {
  await rm(staging, { recursive: true, force: true });
 }
}
