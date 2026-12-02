// Only the single-package npx form rer prints. Other npm options can change
// the resolver, the command, or the registry, and belong to npx itself.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { packageName, exactVersion } from '../package-mode.mjs';

export async function pinnedNpx(command, env, cwd = process.cwd()) {
 if (command[0] !== 'npx') return;
 let index = 1, offline = false, cache = env.npm_config_cache || env.NPM_CONFIG_CACHE || join(env.HOME || homedir(), '.npm');
 for (; index < command.length; index++) {
  const arg = command[index];
  if (arg === '--offline') { offline = true; continue; }
  if (arg === '-y' || arg === '--yes') continue;
  if (arg === '--cache' && command[index + 1]) { cache = command[++index]; continue; }
  if (arg.startsWith('--cache=') && arg.length > 8) { cache = arg.slice(8); continue; }
  break;
 }
 const spec = command[index];
 if (!spec?.startsWith(packageName + '@')) return;
 const version = spec.slice(packageName.length + 1);
 if (!exactVersion.test(version)) return;
 // npm keys its single-package exec cache by the first 16 hex digits of
 // SHA-512(spec). Check only the tree this invocation will actually use.
 const args = command.slice(index + 1);
 if (offline) return { command, args };
 const hash = createHash('sha512').update(spec).digest('hex').slice(0, 16);
 const locations = [cwd, resolve(cwd, cache, '_npx', hash)];
 // --cwd is an argument to rer, not an npm installation source.
 for (const tree of locations) {
  const pkg = join(tree, 'node_modules', packageName);
  try {
   const manifest = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'));
   if (manifest.name !== packageName || manifest.version !== version || manifest.bin?.rer !== 'global/rer.mjs') continue;
   const entry = join(await realpath(pkg), manifest.bin.rer);
   if (await realpath(entry) !== entry || !(await stat(entry)).isFile()) continue;
   await access(entry, constants.X_OK);
   // Use the current Node and the verified entry, in the caller's cwd. Only
   // resolving the launcher is offline. A seed installer retains its policy.
   return { command: [process.execPath, entry, ...args], args, cache: resolve(cwd, cache) };
  } catch (error) {
   if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR' && error.code !== 'EACCES' && error.code !== 'ELOOP' && !(error instanceof SyntaxError)) throw error;
  }
 }
 return { command, args };
}
