// A custom deploy hook that deploys with the kit under its own state file returns
// that file as `state`. rer keeps a pointer to it beside its own records, so
// `rer deploy --remove` finds and removes what the hook deployed.
import { lstat, readFile, rm } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { contained } from './project.mjs';
import { invalid } from './errors.mjs';
import { shared } from './shared.mjs';

const pointer = environment => join('.rer', 'deploy', `${environment}.hook.json`);

export async function validatedHookState(root, state) {
 if (typeof state !== 'string' || !state) throw invalid('A deploy hook returns state as the path of its kit state file in this checkout.');
 const path = isAbsolute(state) ? relative(root, state) : state;
 await contained(root, path);
 return path;
}

export async function rememberHookState(root, environment, state) {
 if (state === undefined) return;
 const path = await validatedHookState(root, state);
 const { privateDirectory, writePrivateFile } = await shared('private-files.mjs');
 await privateDirectory(root, ['.rer', 'deploy']);
 await writePrivateFile(join(root, pointer(environment)), JSON.stringify({ state: path }) + '\n');
}

// The hook's state file for this environment, or undefined when no hook named one.
export async function hookState(root, environment) {
 let text;
 try { text = await readFile(join(root, pointer(environment)), 'utf8'); } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
 let state;
 try { ({ state } = JSON.parse(text)); } catch { throw invalid(`${pointer(environment)} is malformed. Restore it, or remove it to fall back to rer's own deployment record.`); }
 await contained(root, state, { optional: true });
 return state;
}

// Whether rer's own record for the environment exists. A hook that keeps the kit's record there without naming it (Lamp's
// native upload) reads it, as every kit step after the hook does.
export async function ownRecordExists(root, environment) {
 try { await lstat(join(root, '.rer', 'deploy', `${environment}.json`)); return true; }
 catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

export const forgetHookState = (root, environment) => rm(join(root, pointer(environment)), { force: true });
