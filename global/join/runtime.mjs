import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { agentMarkers } from '../../cli/business/device.mjs';

const exec = promisify(execFile);
export async function privateDirectory(path) {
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
export async function signedInAgent(requiredKind) {
 const path = (process.env.PATH ?? '').split(':').filter(isAbsolute);
 const env = { HOME: homedir(), PATH: [dirname(process.execPath), ...path, '/usr/local/bin', '/usr/bin', '/bin'].join(':') };
 for (const key of ['LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS']) {
  if (process.env[key]) env[key] = process.env[key];
 }
 if (process.platform === 'linux') {
  for (const key of ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) {
   if (process.env[key]) env[key] = process.env[key];
  }
 }
 const kinds = requiredKind ? [requiredKind] : agentMarkers().join() === 'claude' ? ['claude', 'codex'] : ['codex', 'claude'];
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
 if (requiredKind) throw Error(`Sign in to the paired ${requiredKind} CLI on this computer, then run the same Connect command again.`);
 throw Error('Join needs Claude Code or Codex signed in as this user. Sign in to your agent, then run the same command again.');
}

export async function checkPython(env) {
 const { stdout } = await exec('python3', ['--version'], { env, timeout: 10_000, maxBuffer: 4_096 }).catch(() => ({}));
 if (!/^Python 3\./.test(stdout ?? '')) throw Error('Join needs Python 3 to run Business work. Install Python 3 and run join again.');
}
