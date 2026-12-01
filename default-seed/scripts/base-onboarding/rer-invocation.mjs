import { accessSync, constants, statSync } from 'node:fs';
import { basename, delimiter, join, resolve } from 'node:path';

// Without the tag npm can satisfy the request with an older seed pin.
const npx = 'npx -y @runeditrun/rer@latest';
const initialDirectory = process.cwd();

const word = value => /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
const absoluteSetting = value => value && !/[\u0000-\u001f\u007f]/u.test(value) ? resolve(initialDirectory, value) : undefined;

function executable(path) {
 try { accessSync(path, constants.X_OK); return statSync(path).isFile(); }
 catch { return false; }
}

function launcher(env, entry) {
 // Older managed launchers record a PATH lookup as just "rer".
 if (env.RER_INVOKED_AS === 'rer') {
  for (const directory of (env.PATH ?? '').split(delimiter)) {
   const candidate = resolve(initialDirectory, directory, 'rer');
   if (executable(candidate)) return candidate;
  }
 }
 if (env.RER_INVOKED_AS && env.RER_INVOKED_AS !== 'rer') return resolve(initialDirectory, env.RER_INVOKED_AS);
 if (['rer', 'rer.mjs'].includes(basename(entry ?? ''))) return resolve(initialDirectory, entry);
}

function isNpx(env, entry) {
 return [entry, process.argv[1]].some(path => path?.split(/[\\/]/).includes('_npx'))
  || /(?:^|\s)npx(?:\/|\s|$)/i.test(env.npm_config_user_agent ?? '')
  || /^npx(?:-cli)?(?:\.[cm]?js)?$/i.test(basename(env.npm_execpath ?? ''))
  || env.npm_lifecycle_event === 'npx' && env.npm_command === 'exec';
}

// Keep the outer launcher's identity when rer delegates or re-execs a pinned CLI.
export function rememberRerInvocation() {
 const path = launcher(process.env, process.argv[1]);
 if (path) process.env.RER_INVOKED_AS = path;
}

// A command prefix ready to paste from another directory. The allowlist holds
// paths for rer's home, pairing and npm cache.
export function rerInvocation({ forExec = false, installedBin } = {}) {
 const env = process.env;
 const path = installedBin ?? launcher(env, process.argv[1]);
 const viaNpx = installedBin === undefined && (!path || isNpx(env, path));
 const home = absoluteSetting(env.RER_HOME);
 const state = absoluteSetting(env.RER_BUSINESS_STATE_DIR);
 const settings = [
  ['RER_HOME', home],
  ['RER_BUSINESS_STATE_DIR', home && state === join(home, 'business') ? undefined : state],
  ['RER_BUSINESS_CREDENTIAL_DIR', absoluteSetting(env.RER_BUSINESS_CREDENTIAL_DIR)],
  ['npm_config_cache', viaNpx ? absoluteSetting(env.npm_config_cache) ?? (home && join(home, 'npm')) : undefined],
 ].filter(([, value]) => value).map(([name, value]) => `${name}=${word(value)}`);
 const command = viaNpx ? npx : executable(path) ? word(path) : `node ${word(path)}`;
 return [...(forExec && settings.length ? ['env'] : []), ...settings, command].join(' ');
}
