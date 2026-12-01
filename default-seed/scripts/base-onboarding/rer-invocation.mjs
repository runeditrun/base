import { accessSync, constants, statSync } from 'node:fs';
import { basename, delimiter, resolve } from 'node:path';

// Without the tag npm can satisfy the request with an older seed pin.
const npx = 'npx -y @runeditrun/rer@latest';
const initialDirectory = process.cwd();

const word = value => /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;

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

// A command prefix ready to paste in a shell. Only name the settings that
// select the workspace's pairing and npm cache. Never render credentials.
export function rerInvocation({ forExec = false } = {}) {
 const env = process.env;
 const path = launcher(env, process.argv[1]);
 const viaNpx = isNpx(env, path);
 const settings = ['RER_BUSINESS_STATE_DIR', 'RER_BUSINESS_CREDENTIAL_DIR', ...(viaNpx ? ['npm_config_cache'] : [])]
  .filter(key => env[key] && !/[\u0000-\u001f\u007f]/u.test(env[key]))
  .map(key => `${key}=${word(resolve(initialDirectory, env[key]))}`);
 const command = viaNpx || !path ? npx : executable(path) ? word(path) : `node ${word(path)}`;
 return [...(forExec && settings.length ? ['env'] : []), ...settings, command].join(' ');
}
