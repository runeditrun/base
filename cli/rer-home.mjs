import { accessSync, chmodSync, constants, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// rer's home: the one folder that holds everything rer keeps on this computer.
// It is, in order:
//   1. RER_HOME when set;
//   2. the nearest .rer-home folder rer made at or above the current folder
//      (so a later command, in a checkout below it or outside any sandbox,
//      finds the same pairing and caches);
//   3. the .rer-home this very command's npx --cache named, at or above the
//      current folder (`npx -y --cache .rer-home/npm @runeditrun/rer ...`, the
//      steps door's own line; npx passes it on as npm_config_cache), sandbox or
//      not: the first command marks it, so every later one there or below
//      agrees and the pairing `business connect` stores is where later calls
//      look (0.2.176 put a Full-access agent's first connect in ~/.rer and its
//      later calls in .rer-home once anything marked it);
//   4. inside Codex's sandbox (CODEX_SANDBOX set), .rer-home in the current
//      folder, which that sandbox lets rer write;
//   5. otherwise ~/.rer, where nothing else moves (an owner who never used a
//      sandbox or that npx line sees no change).
// In cases 1-4 every byte rer and the tools it drives write stays inside it:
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
 // pnpm's store: named, or pnpm (PNPM_HOME set) probes ~/Library/pnpm and every folder up to / for a place to put it.
 npm_config_store_dir: join(home, 'data', 'pnpm', 'store'),
 XDG_CONFIG_HOME: join(home, 'config'),
 XDG_CACHE_HOME: join(home, 'cache'),
 XDG_DATA_HOME: join(home, 'data'),
 XDG_STATE_HOME: join(home, 'state'),
 PLAYWRIGHT_BROWSERS_PATH: join(home, 'playwright'),
});

const madeByRer = folder => { try { return readFileSync(join(folder, '.gitignore'), 'utf8').startsWith(marker); } catch { return false; } };
// Another rer making the same new home this instant has written only part of its .gitignore (sibling checkouts
// starting at once): bytes that are a prefix of rer's own file, in a folder that holds nothing else yet.
const beingMade = folder => { try { return `${marker}*\n`.startsWith(readFileSync(join(folder, '.gitignore'), 'utf8')); } catch { return false; } };
const owned = folder => { try { const info = lstatSync(folder); return info.isDirectory() && !info.isSymbolicLink() && (!process.getuid || info.uid === process.getuid()); } catch { return false; } };
/** A folder home rer made (its marker .gitignore), this user's own and not a link. */
export const isFolderHome = folder => owned(folder) && madeByRer(folder);
const writable = folder => { try { accessSync(folder, constants.W_OK); return true; } catch { return false; } };

/** The folder home a command run in `cwd` uses without RER_HOME: one rer made at or above it (this user's own, never a
 * link), else the one this command's npx --cache named at or above it, else Codex's sandbox's own in `cwd` when the
 * sandbox lets rer write there (its read-only mode does not). */
export function folderHome(cwd = process.cwd(), env = process.env) {
 for (let folder = resolve(cwd); ; folder = dirname(folder)) {
  const candidate = join(folder, folderName);
  if (isFolderHome(candidate)) return candidate;
  if (dirname(folder) === folder) break;
 }
 return namedByNpx(cwd, env) ?? (env.CODEX_SANDBOX && writable(resolve(cwd)) ? join(resolve(cwd), folderName) : undefined);
}

// Whether `folder` is `base` or inside it.
const within = (folder, base) => { const path = relative(base, folder); return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)); };

/** The .rer-home whose npm/ this command's npx --cache named (npm_config_cache), this user's own and not a link, when
 * the folder holding it is `cwd` or above it. A leftover .rer-home that this command did not name is never taken. */
function namedByNpx(cwd, env) {
 const cache = env.npm_config_cache;
 if (!cache || basename(cache) !== 'npm' || basename(dirname(cache)) !== folderName) return undefined;
 const home = dirname(resolve(cwd, cache));
 try { return owned(home) && within(realpathSync(cwd), realpathSync(dirname(home))) ? home : undefined; }
 catch { return undefined; }
}

/** The Business state folder rer 0.2.176 and earlier left a pairing in outside a sandbox: ~/.rer/business, when it holds
 * a pairing made in the folder `home` sits in or below it, and `home` holds none. It is read where it is (its credential
 * is in the Keychain or under ~/.rer, never copied into a folder a repository could commit), so no one approves this
 * computer twice. */
function splitPairing(home, env) {
 if (env.RER_BUSINESS_STATE_DIR || env.CODEX_SANDBOX) return undefined;
 const legacy = join(env.HOME || homedir(), '.rer', 'business');
 for (const name of ['state.json', 'join-pending.json']) {
  try {
   lstatSync(join(home, 'business', name));
   return undefined;
  } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return undefined; }
 }
 try {
  const state = JSON.parse(readFileSync(join(legacy, 'state.json'), 'utf8'));
  return typeof state?.workingFolder === 'string' && isAbsolute(state.workingFolder) && within(state.workingFolder, realpathSync(dirname(home))) ? legacy : undefined;
 } catch { return undefined; }
}

/** Choose rer's home (above) once, at the start of a command: make it absolute in RER_HOME, create it owner-only with a
 * .gitignore that keeps all of it out of any repository it sits in, and fill every unset folder variable from it, so this
 * process and every tool it starts (an older pinned rer, pnpm, wrangler) write inside it. With none of 1-3: nothing changes. */
export function applyRerHome(env = process.env, cwd = process.cwd()) {
 if (env.RER_HOME !== undefined && (!env.RER_HOME.trim() || env.RER_HOME.includes('\0'))) throw Object.assign(Error(`RER_HOME must name a folder, for example RER_HOME="$PWD/${folderName}".`), { exitCode: 2 });
 const given = env.RER_HOME !== undefined, chosen = env.RER_HOME ?? folderHome(cwd, env);
 if (chosen === undefined) return;
 const home = env.RER_HOME = resolve(cwd, chosen);
 const refuse = (reason, fix = 'Move that folder aside') => Object.assign(Error(`rer's home ${home} ${reason}. ${fix}, or set RER_HOME to a new, empty folder of rer's own.`), { exitCode: 2 });
 let info;
 try { info = lstatSync(home); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 if (!info) mkdirSync(home, { recursive: true, mode: 0o700 });
 else if (info.isSymbolicLink() || !info.isDirectory() || (process.getuid && info.uid !== process.getuid())) throw refuse("is not a folder of this user's (or is a link)");
 // It must be rer's alone: its own .gitignore of '*' is what keeps the credential out of every repository. A folder
 // rer did not make may hold only npm/, which `npx --cache` made a moment earlier (install.sh marks its home as rer does).
 else if (!madeByRer(home)) {
  const foreign = readdirSync(home).filter(name => name !== 'npm' && !(name === '.gitignore' && beingMade(home))).sort();
  if (foreign.length) {
   const shown = foreign.slice(0, 5).join(', ') + (foreign.length > 5 ? ` and ${foreign.length - 5} more` : '');
   throw refuse(`already holds ${shown}, which rer did not put there, so git could commit the sign-in credential rer keeps there`, `Move ${foreign.length === 1 ? 'that' : 'those'} out of it (a Node build to a sibling folder such as .node/)`);
  }
 }
 // Owner-only, even when npx made it first for its --cache: it holds the sign-in credential.
 chmodSync(home, 0o700);
 let marked = false;
 try { writeFileSync(join(home, '.gitignore'), `${marker}*\n`, { flag: 'wx', mode: 0o600 }); marked = true; }
 catch (error) { if (error.code !== 'EEXIST') throw error; }
 // Outside any sandbox, a home found above this folder, or the one npx's --cache named here becoming rer's, is said
 // once, so where the pairing and caches live (and a "not paired" elsewhere) is explicable.
 if (!given && !env.CODEX_SANDBOX && dirname(home) !== resolve(cwd)) process.stderr.write(`rer uses the folder home ${home} (found above this folder; RER_HOME chooses another).\n`);
 else if (!given && !env.CODEX_SANDBOX && marked) process.stderr.write(`rer keeps everything for this folder, its Business pairing included, in ${home}, the folder npx's --cache named (RER_HOME chooses another).\n`);
 const split = splitPairing(home, env);
 if (split) {
  env.RER_BUSINESS_STATE_DIR = split;
  process.stderr.write(`rer reads this folder's Business pairing from ${split}, where an earlier rer kept it; everything else stays in ${home}.\n`);
 }
 for (const [name, value] of Object.entries(derived(home))) if (!env[name]) env[name] = value;
}
