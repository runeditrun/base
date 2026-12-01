import { readdir, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { owned, verifiedRuntime } from './node-runtime-cache.mjs';
import { folderName, isFolderHome, rerHome } from './rer-home.mjs';

// An exact Node release this computer already holds outside rer's current home,
// found before any download. Inside Codex's sandbox every seed folder keeps its
// own .rer-home, so the Node one seed's rer verified is not in the next seed's
// cache; and an agent that could not wait for rer often ran the recovery line
// (npm exec --package=node@<pin>), which leaves the release in npm's cache.
// Both are reused in place, on the same terms rer holds its own cache to.

const levels = 4; // this folder and three above it: a workspace's seed folders sit within that

/** rer homes other than the current one: the user's own ~/.rer, and every folder home rer made in this folder, the
 * folders above it (at most four levels, never the home folder or /) or their direct subfolders (sibling seeds). */
async function otherHomes(cwd, env) {
 const user = env.HOME || homedir(), homes = new Set([join(user, '.rer')]), stop = new Set([resolve(user), resolve('/')]);
 let folder = resolve(cwd);
 for (let level = 0; level < levels && !stop.has(folder); level++, folder = dirname(folder)) {
  homes.add(join(folder, folderName));
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
   if (entry.isDirectory() && !['node_modules', '.git', folderName].includes(entry.name)) homes.add(join(folder, entry.name, folderName));
  }
 }
 homes.delete(rerHome(env));
 return [...homes].filter(home => home === join(user, '.rer') || isFolderHome(home));
}

/** node@VERSION as npm exec / npx left it: <cache>/_npx/<hash>/node_modules/node/bin/node, in the npm cache this command
 * uses, the user's ~/.npm, and the npm caches of the rer homes found. */
async function npmCopies(version, env, homes) {
 const caches = new Set([env.npm_config_cache, env.NPM_CONFIG_CACHE, join(env.HOME || homedir(), '.npm'), ...homes.map(home => join(home, 'npm'))].filter(Boolean).map(path => resolve(path)));
 const found = [];
 for (const cache of caches) for (const entry of await readdir(join(cache, '_npx')).catch(() => [])) {
  const pkg = join(cache, '_npx', entry, 'node_modules', 'node');
  try { if (JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8')).version === version) found.push(join(pkg, 'bin', process.platform === 'win32' ? 'node.exe' : 'node')); } catch {}
 }
 return found;
}

/** The first exact Node VERSION found as above, as { binary, source }, or undefined. `matches` runs the binary's --version. */
export async function reusableRuntime(version, { cwd = process.cwd(), env = process.env, matches }) {
 const homes = await otherHomes(cwd, env);
 for (const home of homes) {
  try { return { binary: await verifiedRuntime(home, version), source: `rer's cache in ${home}` }; } catch {}
 }
 for (const candidate of await npmCopies(version, env, homes)) {
  let binary; try { binary = await realpath(candidate); await owned(binary, false); } catch { continue; } // this user's own file, writable by nobody else
  if (matches(binary, version)) return { binary, source: `npm's cache (${candidate})` };
 }
}
