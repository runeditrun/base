import { access, readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { hookState } from './deploy-hook-record.mjs';
import { deployAgain } from './deploy-inputs.mjs';
import { contained } from './project.mjs';
import { RerError } from './errors.mjs';

const recordPath = environment => join('.rer', 'deploy', `${environment}.json`);

// Existing-deployment commands share the same hook pointer and default record.
// A first deploy still creates its record through the kit as before.
export async function deploymentRecord(root, options) {
 const environment = options.environment ?? 'production';
 const state = await hookState(root, environment);
 const path = await contained(root, state ?? recordPath(environment), { optional: true });
 try { await access(path); }
 catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const availableDeployments = (await heldDeployments(root)).map(({ environment }) => ({ environment, command: commandFor(options, environment) }));
  const held = availableDeployments.length
   ? `It holds:\n${availableDeployments.map(item => `  ${item.environment}: ${item.command}`).join('\n')}`
   : 'This checkout holds no deployment environments. Run it from the checkout that deployed it.';
  const signin = options.verb === 'signin';
  throw new RerError(signin ? 'safety_refusal' : 'command_failed', `No deployment of the ${environment} environment in this checkout. ${held}`, signin ? 4 : 1, { environment, availableDeployments });
 }
 return state;
}

// The deployments this checkout holds: each environment with its owner-state record.
export async function heldDeployments(root) {
 const held = await Promise.all((await environmentNames(root, '.rer/deploy', /^(.+?)(?:\.hook)?\.json$/)).map(async environment => {
  try {
   const record = await ownFile(root, environment);
   return ownRecord(record, environment) ? { environment, record } : undefined;
  } catch { return undefined; } // An unrelated or broken file is not a held deployment.
 }));
 return held.filter(Boolean).sort((a, b) => a.environment.localeCompare(b.environment));
}

// The deployments this checkout holds, with those a tool's own deploy script recorded in its own place
// (`state` is that path), and apart from them the records that are there but cannot be read, by path.
export async function recordedDeployments(root) {
 const held = new Map(), unreadable = new Map();
 const add = async (environment, path, read, matches, state) => {
  if (held.has(environment)) return;
  try {
   const record = await read();
   if (!matches(record, environment)) return;
   held.set(environment, { record, ...(state ? { state: path } : {}) });
   unreadable.delete(environment);
  } catch (error) {
   // A tool's environment folder may hold only its saved settings.
   if (!state || error.code !== 'ENOENT') unreadable.set(environment, error.path ? relative(root, error.path) : path);
  }
 };
 for (const name of await environmentNames(root, '.rer/deploy', /^(.+?)(?:\.hook)?\.json$/)) await add(name, recordPath(name), () => ownFile(root, name), ownRecord);
 for (const [directory, pattern, file, matches] of [
  ['.rer/deploy/environments', /^([^.]+)$/, 'state.json', ownRecord],
  ['.seed/deployment', /^(.+)\.json$/, undefined, toolRecord],
 ]) for (const name of await environmentNames(root, directory, pattern)) {
  const path = file ? join(directory, name, file) : join(directory, `${name}.json`);
  await add(name, path, () => jsonFile(root, path), matches, true);
 }
 return { held, unreadable };
}

// The environments a folder's entries name, spelled as the deploy kit accepts them.
async function environmentNames(root, directory, pattern) {
 let entries;
 try { entries = await readdir(await contained(root, directory, { optional: true })); }
 catch (error) { if (error.code === 'ENOENT') return []; throw error; }
 return [...new Set(entries.map(entry => pattern.exec(entry)?.[1]).filter(name => name?.length <= 32 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)))];
}

const jsonFile = async (root, path) => JSON.parse(await readFile(await contained(root, path, { optional: true }), 'utf8'));
const ownFile = async (root, environment) => jsonFile(root, await hookState(root, environment) ?? recordPath(environment));
const ownRecord = (record, environment) => record?.kind === 'rer-deploy-owner-state' && record.environment === environment;
// A tool's own format names its environment or, without one, what it deployed. Saved settings beside it do neither.
const toolRecord = (record, environment) => record?.environment === undefined
 ? ['owned', 'receipt', 'worker', 'origin'].some(key => record?.[key])
 : record.environment === environment;

function commandFor(options, environment) {
 const scoped = { ...options, environment };
 if (options.verb === 'signin') return deployAgain(scoped, options.mail ? 'signin --mail' : 'signin');
 const again = deployAgain(scoped);
 if (options.remove) return `${again} --remove`;
 if (options.setSecret) return `${again} --set-secret ${options.setSecret}`;
 if (options.reopenInstallationKey) return `${again} --reopen-installation-key ${options.reopenInstallationKey}`;
 if (options.rotateSecret) return `${again} --rotate-secret ${options.rotateSecret}`;
 if (options.unsetSecret) return `${again} --unset-secret ${options.unsetSecret}`;
 return again;
}
