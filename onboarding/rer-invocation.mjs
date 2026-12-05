import { accessSync, constants, statSync } from 'node:fs';
import { basename, delimiter, join, relative, resolve } from 'node:path';

const { runningVersion } = await import(basename(import.meta.dirname) === 'base-onboarding'
 ? '../base-cli/cli/version.mjs'
 : '../cli/version.mjs');
const initialDirectory = process.cwd();
let packageVersion;

const word = value => /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
const absoluteSetting = value => value && !/[\u0000-\u001f\u007f]/u.test(value) ? resolve(initialDirectory, value) : undefined;
// npm reads its cache before rer discovers a folder home. Keep the cache it
// was given, and name the released launcher that is running, pinned, even
// inside an older seed pin. A dispatcher started directly has no launcher version.
const npmCache = absoluteSetting(process.env.npm_config_cache);
// Hints may run after `cd`, so express npm's relative cache path from that directory.
const npx = (version, workingDirectory = initialDirectory) => {
 const cache = npmCache && relative(resolve(initialDirectory, workingDirectory), npmCache);
 return `npx -y${npmCache ? ` --cache ${word(cache || '.')}` : ''} -- @runeditrun/rer@${version}`;
};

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

// npm follow-ups use the same working folder, where rer discovers its home.
// An installed bin can carry its selected home into another directory.
export function rerInvocation({ forExec = false, installedBin, workingDirectory = initialDirectory } = {}) {
 const env = process.env;
 const path = installedBin ?? launcher(env, process.argv[1]);
 const version = installedBin === undefined && (!path || isNpx(env, path))
  ? env.RER_LAUNCHER_VERSION || (packageVersion ??= runningVersion({ stampSource: false }))
  : undefined;
 const home = absoluteSetting(env.RER_HOME);
 const state = absoluteSetting(env.RER_BUSINESS_STATE_DIR);
 const settings = [
  ['RER_HOME', version ? undefined : home],
  ['RER_BUSINESS_STATE_DIR', home && state === join(home, 'business') ? undefined : state],
  ['RER_BUSINESS_CREDENTIAL_DIR', absoluteSetting(env.RER_BUSINESS_CREDENTIAL_DIR)],
 ].filter(([, value]) => value).map(([name, value]) => `${name}=${word(value)}`);
 const command = version ? npx(version, workingDirectory) : !path ? 'rer' : executable(path) ? word(path) : `node -- ${word(path)}`;
 return [...(forExec && settings.length ? ['env'] : []), ...settings, command].join(' ');
}
