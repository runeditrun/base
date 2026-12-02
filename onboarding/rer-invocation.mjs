import { accessSync, constants, statSync } from 'node:fs';
import { basename, delimiter, join, relative, resolve } from 'node:path';

const initialDirectory = process.cwd();

const word = value => /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
const absoluteSetting = value => value && !/[\u0000-\u001f\u007f]/u.test(value) ? resolve(initialDirectory, value) : undefined;
// npm reads its cache before rer discovers a folder home. Keep the cache it
// was given, and name the released launcher that is running, pinned, even
// inside an older seed pin: @latest can name a version npm cannot install yet
// for minutes after a publish. An older launcher sets no version.
const npmCache = absoluteSetting(process.env.npm_config_cache);
const npx = () => `npx -y${npmCache ? ` --cache ${word(relative(initialDirectory, npmCache) || '.')}` : ''} -- @runeditrun/rer@${process.env.RER_LAUNCHER_VERSION || 'latest'}`;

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
export function rerInvocation({ forExec = false, installedBin } = {}) {
 const env = process.env;
 const path = installedBin ?? launcher(env, process.argv[1]);
 const viaNpx = installedBin === undefined && (!path || isNpx(env, path));
 const home = absoluteSetting(env.RER_HOME);
 const state = absoluteSetting(env.RER_BUSINESS_STATE_DIR);
 const settings = [
  ['RER_HOME', viaNpx ? undefined : home],
  ['RER_BUSINESS_STATE_DIR', home && state === join(home, 'business') ? undefined : state],
  ['RER_BUSINESS_CREDENTIAL_DIR', absoluteSetting(env.RER_BUSINESS_CREDENTIAL_DIR)],
 ].filter(([, value]) => value).map(([name, value]) => `${name}=${word(value)}`);
 const command = viaNpx ? npx() : executable(path) ? word(path) : `node -- ${word(path)}`;
 return [...(forExec && settings.length ? ['env'] : []), ...settings, command].join(' ');
}
