import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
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

// Claude Code finds its sign-in in the macOS keychain by the login name, and
// the saved environment is all that the helper's later sessions get.
export function loginNames() {
 let name = process.env.USER;
 if (!name) try { name = userInfo().username; } catch { return {}; }
 return { USER: name, LOGNAME: process.env.LOGNAME || name };
}

const agents = {
 claude: { name: 'Claude Code', status: ['auth', 'status'], signIn: 'auth login', signedOut: /"loggedIn"\s*:\s*false/,
  apiKey: /"authMethod"\s*:\s*"api_key/, plan: 'Claude plan', removeKey: env => `take the key (ANTHROPIC_API_KEY or apiKeyHelper) out of ${join(env.CLAUDE_CONFIG_DIR ?? join(env.HOME, '.claude'), 'settings.json')}, then ` },
 codex: { name: 'Codex', status: ['login', 'status'], signIn: 'login', signedOut: /not logged in/i,
  apiKey: /\bAPI key\b/i, plan: 'ChatGPT plan', removeKey: () => '' },
};
const statusSeconds = 30;
// Each cause has its own remedy. The command's output can name the account, so
// it is read here and never repeated.
function statusFailure(kind, bin, error) {
 const { name, status, signIn, signedOut } = agents[kind], command = [bin, ...status].join(' ');
 if (typeof error.code === 'string') return { text: `${name} could not start: ${command} failed with ${error.code}. Repair or reinstall ${name}.` };
 if (error.killed) return { text: `${name} did not answer within ${statusSeconds} seconds: ${command}. Run that command yourself until it answers.` };
 if (signedOut.test(`${error.stdout}\n${error.stderr}`)) {
  return { signedOut: true, text: `${name} says it is not signed in on this computer (${command}). Sign in with ${bin} ${signIn}. A key set only in this session does not reach the background helper. If you are signed in, an agent’s sandbox can hide it: use the Terminal app.` };
 }
 return { text: `${name} could not say whether it is signed in: ${command} ended with ${error.signal ?? `exit ${error.code}`}. Run that command yourself to see why, and mend that first.` };
}

// An API key is billed apart from the owner's plan, so say who pays. The status
// output can hold part of the key and is never repeated.
function sayWhoPays(kind, bin, env, { stdout, stderr }) {
 const { name, signIn, apiKey, plan, removeKey } = agents[kind];
 if (!apiKey.test(`${stdout}\n${stderr}`)) return;
 process.stdout.write(`${name} uses an API key on this computer, so every session of the background helper is billed to that key and not to your ${plan}. To use your plan, ${removeKey(env)}run ${bin} ${signIn}; the next session uses it.\n`);
}

// A login agent uses the OS user's existing auth files. Capture only the
// executable, relevant auth directory, and non-secret launch environment.
export async function signedInAgent(requiredKind) {
 const path = (process.env.PATH ?? '').split(':').filter(isAbsolute);
 const env = { HOME: homedir(), ...loginNames(), PATH: [dirname(process.execPath), ...path, '/usr/local/bin', '/usr/bin', '/bin'].join(':') };
 for (const key of ['LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS']) {
  if (process.env[key]) env[key] = process.env[key];
 }
 if (process.platform === 'linux') {
  for (const key of ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) {
   if (process.env[key]) env[key] = process.env[key];
  }
 }
 const kinds = requiredKind ? [requiredKind] : agentMarkers().join() === 'claude' ? ['claude', 'codex'] : ['codex', 'claude'];
 const failures = [];
 for (const kind of kinds) {
  const key = kind === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR';
  const agentEnv = { ...env, ...(process.env[key] ? { [key]: resolve(process.env[key]) } : {}) };
  for (const directory of new Set(path)) {
   const bin = join(directory, kind);
   try { await access(bin, constants.X_OK); } catch { continue; }
   try {
    const status = await exec(bin, agents[kind].status, { env: agentEnv, timeout: statusSeconds * 1_000, maxBuffer: 65_536 });
    sayWhoPays(kind, bin, agentEnv, status);
    return { kind, bin, env: agentEnv };
   } catch (error) { failures.push(statusFailure(kind, bin, error)); }
  }
 }
 const failure = failures.find(({ signedOut }) => signedOut) ?? failures[0];
 const missing = `The background helper needs ${kinds.map(kind => agents[kind].name).join(' or ')}, and no folder on PATH has the ${kinds.join(' or ')} command. Install it or add its folder to PATH.`;
 throw Error(`${failure?.text ?? missing} Then run the same command again.`);
}

export async function checkPython(env) {
 const { stdout } = await exec('python3', ['--version'], { env, timeout: 10_000, maxBuffer: 4_096 }).catch(() => ({}));
 if (!/^Python 3\./.test(stdout ?? '')) throw Error('Join needs Python 3 to run Business work. Install Python 3 and run join again.');
}

export class SandboxRefusal extends Error {}

// A session can exit successfully even when every command inside it fails.
// Test a command in the helper's folder. Never relay arbitrary agent output.
export async function checkSandbox({ agent: { kind, bin }, folder, env }) {
 if (kind !== 'codex' || process.platform !== 'linux') return;
 const ask = args => exec(bin, args, { cwd: folder, env, timeout: statusSeconds * 1_000, maxBuffer: 1_048_576 });
 const test = 'codex sandbox -- /bin/true';
 const error = await ask(['sandbox', '--', '/bin/true']).then(() => null, error => error);
 if (!error) return;
 const refusal = error.stderr?.match(/^[ \t]*bwrap:.*$/m)?.[0].trim();
 if (!refusal) {
  // Older CLIs and nested sandboxes can fail the check itself.
  const reason = error.killed ? `no answer in ${statusSeconds} seconds` : error.signal ?? (typeof error.code === 'number' ? `exit ${error.code}` : error.code);
  process.stderr.write(`Connect could not verify that Codex can run the helper’s commands (${reason}). Installation will continue. An agent’s sandbox can block this check. In your own terminal, run ${test} in this folder to see why.\n`);
  return;
 }
 // The sandbox subcommand forces a sandbox even when the owner's settings
 // don't use one. Doctor can tell us that choice, but cannot prove it works.
 let mode;
 try {
  // Doctor exits 1 when any of its checks fails, and still prints the whole report.
  const { stdout } = await ask(['doctor', '--json']).catch(error => {
   if (error.code === 1) return error;
   throw error;
  });
  mode = JSON.parse(stdout).checks['sandbox.helpers'].details['filesystem sandbox'];
 } catch { /* A failed or unreadable report cannot override a refusal. */ }
 if (mode === 'unrestricted') return;
 const cause = refusal.match(/^bwrap: (?:setting up uid map: Permission denied|loopback: Failed RTM_NEWADDR: Operation not permitted)$/)?.[0] ?? 'bwrap refused the test command';
 throw new SandboxRefusal(`Connect paused. Codex could not run a command in its Linux sandbox (${cause}).${mode ? '' : ' Codex doctor could not confirm the sandbox settings.'}
Ask whoever looks after this computer to check the sandbox setup. On Ubuntu 26.04 Server, installing the bubblewrap package may be enough.
On Ubuntu 24.04 the packages alone are not enough, even after a restart. The bwrap-userns-restrict AppArmor profile from apparmor-profiles must also be copied into /etc/apparmor.d and loaded. Read the Ubuntu instructions at https://learn.chatgpt.com/docs/sandboxing before recommending any steps.
In your own terminal, try ${test} in this folder. Once it works, run the same Connect command here again. Your pairing is saved.`);
}
