// One pnpm store per checkout, chosen when its dependencies are first linked
// and reused by every later pnpm call rer makes there: the frozen install, the
// pinned-package install, ~/.local/bin/rer pnpm (a pin update or add) and the
// scripts rer run starts. Two calls that name different stores fail: pnpm
// refuses with ERR_PNPM_UNEXPECTED_STORE, or under CI=true (rer install)
// silently empties node_modules and relinks it from the other store, so the
// next call that named the first store is refused.
//  1. node_modules is already linked: that store, whoever linked it.
//  2. The caller names one (npm_config_store_dir): that one.
//  3. pnpm's own store, shared by every checkout, when this process can write it.
//  4. Otherwise (an agent sandbox that may write only its workspace) the
//     checkout's ignored .seed/pnpm-store.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const named = /^npm_config_store[-_]dir$/i;

export async function linkedStore(root) {
 let text;
 try { text = await readFile(join(root, 'node_modules', '.modules.yaml'), 'utf8'); } catch { return undefined; }
 const value = /^storeDir:[ \t]*(.+?)[ \t]*$/m.exec(text)?.[1];
 return value?.replace(/^(['"])(.*)\1$/, '$2') || undefined;
}

// pnpm 10's default store location (it appends its own v10 folder).
export function defaultStore(env = process.env) {
 const home = env.HOME || homedir();
 if (env.PNPM_HOME) return join(env.PNPM_HOME, 'store');
 if (process.platform === 'darwin') return join(home, 'Library', 'pnpm', 'store');
 if (process.platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'pnpm', 'store');
 return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'pnpm', 'store');
}

// A sandbox can refuse a write that permission bits allow, so try one.
async function writable(directory) {
 const probe = join(directory, `.rer-write-probe-${process.pid}`);
 try { await mkdir(directory, { recursive: true }); await writeFile(probe, ''); await rm(probe, { force: true }); return true; }
 catch { return false; }
}

/** The store rer's pnpm calls in ROOT use, or undefined for pnpm's own choice (a caller's npm_config_store_dir or pnpm's default). */
export async function projectStore(root, env = process.env) {
 const linked = await linkedStore(root);
 if (linked) return linked;
 if (Object.entries(env).some(([key, value]) => named.test(key) && value)) return undefined;
 if (await writable(defaultStore(env))) return undefined;
 return join(root, '.seed', 'pnpm-store');
}

/** Put ROOT's store into ENV (rer's own pnpm calls and their children inherit it); returns the store, when rer chose it. */
export async function useProjectStore(root, env = process.env) {
 const store = await projectStore(root, env);
 if (!store) return undefined;
 for (const key of Object.keys(env)) if (named.test(key)) delete env[key];
 env.npm_config_store_dir = store;
 return store;
}
