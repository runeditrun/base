import { accessSync, statSync, constants } from 'node:fs';
import { delimiter, join, resolve, sep } from 'node:path';
import { folderHome } from '../rer-home.mjs';

const plainNpx = 'npx -y @runeditrun/rer';
const word = value => /^[A-Za-z0-9_./~:@%+=,-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;

function onPath(path = '') {
 // npm exec puts node_modules/.bin directories on PATH only for its own run.
 for (const directory of path.split(delimiter).filter(entry => entry && !entry.endsWith(join('node_modules', '.bin')))) {
  const candidate = join(directory, 'rer');
  try { accessSync(candidate, constants.X_OK); if (statSync(candidate).isFile()) return true; }
  catch (error) { if (!['ENOENT', 'EACCES', 'ENOTDIR'].includes(error.code)) throw error; }
 }
 return false;
}

// How the person runs this rer again from their own shell in a later turn.
// An npx run leaves nothing installed; install.sh says which launcher it ran
// (RER_INVOKED_AS), since it adds that launcher to PATH only for itself.
// With a folder home, npx needs its cache there too (npm starts before rer, and
// a sandbox refuses ~/.npm): the absolute path works from any folder.
export function rerCommand(env = process.env) {
 const npx = env.RER_HOME && !env.RER_HOME.includes('\0') ? `npx -y --cache ${word(join(resolve(env.RER_HOME), 'npm'))} @runeditrun/rer` : plainNpx;
 // The running entry identifies the invocation even when its dispatcher was
 // delegated to a checkout's pinned copy in another package/cache directory.
 if ((process.argv[1] ?? '').split(sep).includes('_npx')) return npx;
 if (env.RER_INVOKED_AS) return env.RER_INVOKED_AS === 'rer' ? '~/.local/bin/rer' : word(env.RER_INVOKED_AS);
 return onPath(env.PATH) ? '~/.local/bin/rer' : npx;
}

// A rer business command the person can paste into another shell, such as a
// terminal outside an agent sandbox: it names RER_HOME (unless this folder finds the same
// home by itself, so a Codex prefix rule still matches) and the state folder when chosen
// (a state folder RER_HOME derived goes unnamed: RER_HOME brings it back).
export function businessCommand(verb, env = process.env) {
 const home = env.RER_HOME && !env.RER_HOME.includes('\0') ? resolve(env.RER_HOME) : undefined;
 const found = home !== undefined && folderHome(process.cwd(), {}) === home;
 const derived = { RER_BUSINESS_STATE_DIR: home && join(home, 'business') };
 const folders = [...(home && !found ? [['RER_HOME', home]] : []), ...['RER_BUSINESS_STATE_DIR', 'RER_BUSINESS_CREDENTIAL_DIR'].map(key => [key, env[key]])].map(([key, folder]) => {
  return folder && !folder.includes('\0') && (key === 'RER_HOME' || resolve(folder) !== derived[key]) ? `${key}=${word(resolve(folder))} ` : '';
 }).join('');
 return `${folders}${rerCommand(env)} business ${verb}`;
}
