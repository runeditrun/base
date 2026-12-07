import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { basename, delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '../parse.mjs';
import { readRegularJson } from './files.mjs';
import { executableOnPath } from './pinned-npx.mjs';

const ownRoot = fileURLToPath(new URL('../..', import.meta.url));
const globalEntry = join(ownRoot, 'global/rer.mjs'), binEntry = join(ownRoot, 'bin/rer.mjs');
const deployFlags = new Set(['--cwd', '--environment', '--platform', '--non-interactive', '--json',
 '--owner-name', '--answers', '--env-file', '--allow-seed-defaults', '--no-queue', '--yes']);

async function managedDeploy(args, env) {
 let options;
 try { options = parse(args); } catch { return false; }
 if (options.forwarded.length || options.platform === 'container' || [...options.supplied].some(flag => !deployFlags.has(flag))) return false;
 // Isolated deploy uses only rer's controller in this process. In trusted
 // mode the launcher can also dispatch independent commands; exclude them.
 if (env.RER_DEPLOY_CONTROL) return true;
 for (let root = options.cwd;; root = dirname(root)) {
  try {
   const descriptor = await readRegularJson(join(root, 'OPERATIONS.json'));
   return descriptor?.version === 2 && Boolean(descriptor.seedContract);
  } catch (error) {
   if (error.code !== 'ENOENT' || options.supplied.has('--cwd') || dirname(root) === root) return false;
  }
 }
}

// Only this package's executable receives a new credential. Package metadata or a
// command's name alone do not establish that the running code is ours.
export async function renewalLauncher(command, pinned, env) {
 const args = pinned?.args ?? command.slice(1);
 if (args[0] !== 'deploy' || args.includes('--')) return;
 if (pinned ? pinned.entry !== globalEntry : !['rer', 'rer.mjs'].includes(basename(command[0]))) return;
 if (!await managedDeploy(args, env)) return;
 if (pinned) return pinned.command;
 const entry = await executableOnPath(command[0], env);
 if (!entry) return;
 if (entry === binEntry || entry === globalEntry) return [process.execPath, '--', entry, ...args];

 // A user install's shell script sets the invocation name then execs its current
 // launcher. Recognize the complete script at its installed location. Resolve
 // current once and spawn the absolute version, even if an update switches it.
 try {
  // Vendored seed CLIs have no installed global launcher or layout module.
  if (await realpath(globalEntry) !== globalEntry) return;
  const { layout, launcherScript } = await import(new URL('../../global/cli/layout.mjs', import.meta.url));
  const paths = layout(env);
  if (entry !== join(await realpath(dirname(paths.launcher)), 'rer') ||
      await realpath(join(paths.current, 'global/rer.mjs')) !== globalEntry) return;
  const expected = Buffer.from(launcherScript(paths.data));
  const file = await open(entry, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
   const info = await file.stat();
   if (!info.isFile() || info.size !== expected.length || !(await file.readFile()).equals(expected)) return;
  } finally { await file.close(); }
  const privateBin = join(paths.data, 'node/bin');
  if (await executableOnPath(join(privateBin, 'node'), env)) env.PATH = (env.PATH ?? '') + delimiter + privateBin;
  env.RER_INVOKED_AS = entry;
  return [process.execPath, '--', globalEntry, ...args];
 } catch (error) {
  if (!['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'].includes(error.code)) throw error;
 }
}
