import { chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// rer's home: the one folder that holds everything rer keeps on this computer.
// It is, in order:
//   1. RER_HOME when set;
//   2. the nearest .rer-home folder rer made at or above the current folder
//      (so a later command, in a checkout below it or outside any sandbox,
//      finds the same pairing and caches);
//   3. inside Codex's sandbox (CODEX_SANDBOX set), .rer-home in the current
//      folder, which that sandbox lets rer write;
//   4. otherwise ~/.rer, where nothing else moves (an owner who never used a
//      sandbox sees no change).
// In cases 1-3 every byte rer and the tools it drives write stays inside it:
//   node/  pnpm/        rer's verified Node and pnpm runtimes (one shared,
//                       locked download per pin for every checkout below it)
//   business/           Business state; business/credentials/ holds the device
//                       credential as an owner-only file (never the Keychain)
//   servers/ jobs/ door/ local/   the server registry, job queue, front door, companion
//   npm/                npm's cache for what rer runs (npx itself needs
//                       --cache .rer-home/npm: npm starts before rer does)
//   config/ cache/ data/ state/   XDG folders for the tools rer runs (wrangler's
//                       config and logs, pnpm's store, corepack) and rer's own
//                       install root (data/rer, bin/) and update notice
//   playwright/         browsers the headless owner-entry probe downloads
// Each variable named in `derived` still overrides its one folder.
export const folderName = '.rer-home';
const marker = '# Everything rer keeps on this computer, including a sign-in credential. Never commit it.\n';
export const rerHome = (env = process.env) => env.RER_HOME ? resolve(env.RER_HOME) : join(env.HOME || homedir(), '.rer');

const derived = home => ({
 RER_SERVERS_DIR: join(home, 'servers'),
 RER_JOBS_DIR: join(home, 'jobs'),
 RER_DOOR_DIR: join(home, 'door'),
 RER_BUSINESS_STATE_DIR: join(home, 'business'),
 RER_LOCAL_HOME: join(home, 'local'),
 npm_config_cache: join(home, 'npm'),
 XDG_CONFIG_HOME: join(home, 'config'),
 XDG_CACHE_HOME: join(home, 'cache'),
 XDG_DATA_HOME: join(home, 'data'),
 XDG_STATE_HOME: join(home, 'state'),
 PLAYWRIGHT_BROWSERS_PATH: join(home, 'playwright'),
});

const madeByRer = folder => { try { return readFileSync(join(folder, '.gitignore'), 'utf8').startsWith(marker); } catch { return false; } };

/** The folder home a command run in `cwd` uses without RER_HOME: one rer made above it, else Codex's sandbox's own. */
export function folderHome(cwd = process.cwd(), env = process.env) {
 for (let folder = resolve(cwd); ; folder = dirname(folder)) {
  if (madeByRer(join(folder, folderName))) return join(folder, folderName);
  if (dirname(folder) === folder) break;
 }
 return env.CODEX_SANDBOX ? join(resolve(cwd), folderName) : undefined;
}

/** Choose rer's home (above) once, at the start of a command: make it absolute in RER_HOME, create it owner-only with a
 * .gitignore that keeps all of it out of any repository it sits in, and fill every unset folder variable from it, so this
 * process and every tool it starts (an older pinned rer, pnpm, wrangler) write inside it. With none of 1-3: nothing changes. */
export function applyRerHome(env = process.env, cwd = process.cwd()) {
 if (env.RER_HOME !== undefined && (!env.RER_HOME.trim() || env.RER_HOME.includes('\0'))) throw Object.assign(Error(`RER_HOME must name a folder, for example RER_HOME="$PWD/${folderName}".`), { exitCode: 2 });
 const chosen = env.RER_HOME ?? folderHome(cwd, env);
 if (chosen === undefined) return;
 const home = env.RER_HOME = resolve(cwd, chosen);
 let info;
 try { info = lstatSync(home); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 if (!info) mkdirSync(home, { recursive: true, mode: 0o700 });
 else if (info.isSymbolicLink() || !info.isDirectory() || (process.getuid && info.uid !== process.getuid())) throw Object.assign(Error(`rer's home ${home} is not a folder of this user's (or is a link). Set RER_HOME to a real folder, for example RER_HOME="$PWD/${folderName}".`), { exitCode: 2 });
 // Owner-only, even when npx made it first for its --cache: it holds the sign-in credential.
 chmodSync(home, 0o700);
 try { writeFileSync(join(home, '.gitignore'), `${marker}*\n`, { flag: 'wx', mode: 0o600 }); }
 catch (error) { if (error.code !== 'EEXIST') throw error; }
 for (const [name, value] of Object.entries(derived(home))) if (!env[name]) env[name] = value;
}
