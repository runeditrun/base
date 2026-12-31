// Find the project an invocation acts on: the nearest OPERATIONS.json at or
// above the working directory, or exactly --cwd DIR. Then pick whose code runs it.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exactVersion } from '../cli/package-mode.mjs';
import { compareVersions } from './update/registry.mjs';
import { ownManifest, ownRoot, packageName } from './package-info.mjs';
import { compatibleDeployKit, executorBoundInstallerKit, groupingKit, mailSettingsKit, nativeVersionKit, providerReadKit, unmarkedOwnerKit } from './launch/pinned-deploy-kit.mjs';
import { defaultSlots } from '../modules/job-queue/config.mjs';

// The value of --cwd among the wrapper flags (never after a -- separator).
function cwdFlag(args) {
 for (let i = 0; i < args.length; i++) {
  if (args[i] === '--') return undefined;
  if (args[i] === '--cwd') return { index: i + 1, value: args[i + 1] };
 }
 return undefined;
}

export function descriptorProfile(file) {
 let descriptor;
 try { descriptor = JSON.parse(readFileSync(file, 'utf8')); } catch { return { profile: 'unreadable' }; }
 if (descriptor?.version === 2) return { profile: descriptor.seedContract ? 'first-party' : 'independent' };
 return { profile: 'unsupported', version: descriptor?.version };
}

const projectRoot = directory => { try { return statSync(join(directory, 'OPERATIONS.json')).isFile() ? realpathSync(directory) : undefined; } catch { return undefined; } };

// --cwd names the project root itself, as the pinned dispatcher reads it: no
// upward search. When it names no project, the dispatcher of the checkout
// around the working directory (else this package's own) receives it
// unchanged, as an absolute path, and refuses it with its own message.
export function locate(argv) {
 const flag = cwdFlag(argv.slice(1)), args = answersFromHere(argv);
 if (flag?.value !== undefined) {
  // A value the dispatcher's parser rejects (empty, or another flag) reaches it as given.
  const usable = flag.value.trim() && !flag.value.startsWith('--'), named = resolve(process.cwd(), flag.value), root = usable ? projectRoot(named) : undefined;
  if (root) { args[flag.index + 1] = root; return { root, args, ...descriptorProfile(join(root, 'OPERATIONS.json')) }; }
  if (usable) args[flag.index + 1] = named;
  const near = around(process.cwd());
  return { root: near && ['first-party', 'independent'].includes(descriptorProfile(join(near, 'OPERATIONS.json')).profile) ? near : undefined, args, profile: 'refused' };
 }
 const root = around(process.cwd());
 return { root, args, ...(root ? descriptorProfile(join(root, 'OPERATIONS.json')) : { profile: 'none' }) };
}

// rer moves into the project before it reads --answers, so a relative path would
// then mean "from the project root", not from where the person typed it (a folder
// inside the checkout, or the folder beside it with --cwd). Say it in full before.
export function answersFromHere(argv) {
 const args = [...argv];
 if (!['setup', 'deploy'].includes(args[0])) return args;
 for (let i = 1; i < args.length - 1; i++) {
  if (args[i] === '--') break;
  if (args[i] === '--answers') { if (args[i + 1] && !args[i + 1].startsWith('--')) args[i + 1] = resolve(process.cwd(), args[i + 1]); break; }
 }
 return args;
}

// The nearest project root at or above a directory.
function around(start) {
 for (let directory = start; ; directory = dirname(directory)) {
  const root = projectRoot(directory);
  if (root) return root;
  if (dirname(directory) === directory) return undefined;
 }
}

export function unsupportedMessage(root, version) {
 return `${join(root, 'OPERATIONS.json')} is an OPERATIONS version ${version ?? '(none)'} descriptor, which rer does not run. Use the commands that project documents, or move it to OPERATIONS version 2.`;
}

// The rer package a checkout pins in package.json (package mode): the declared
// specifier, the version node_modules holds, and whether that installed copy is
// the one to run (`ready`: present, and equal to an exact pin). undefined for a
// checkout that does not declare it.
export function pinnedPackage(root) {
 let manifest;
 try { manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { return undefined; }
 const declared = manifest.devDependencies?.[packageName] ?? manifest.dependencies?.[packageName];
 if (!declared) return undefined;
 let installed;
 try { installed = JSON.parse(readFileSync(join(root, 'node_modules', packageName, 'package.json'), 'utf8')).version; } catch {}
 return { declared, installed, ready: installed !== undefined && (installed === declared || !exactVersion.test(declared)) };
}

// What runs a checkout's verbs: `entry` is the dispatcher (the verbs
// themselves) and, for a pinned package, `launcher` is its own rer command.
// 1. the checkout's own pinned package, once node_modules holds the version
// package.json pins (see pinnedPackage), 2. its vendored scripts/rer.mjs, 3. this package's
// bundled dispatcher.
export function dispatcher(root) {
 const pinned = root ? pinnedPackage(root) : undefined;
 if (pinned?.ready) {
  const location = realpathSync(join(root, 'node_modules', packageName));
  // This package is that pin: it runs the checkout itself, whatever else the checkout holds.
  if (location === ownRoot) return { mode: 'bundled', entry: join(ownRoot, 'bin/rer.mjs') };
  if (existsSync(join(location, 'global/rer.mjs'))) return { mode: 'package', entry: join(location, 'bin/rer.mjs'), launcher: join(location, 'global/rer.mjs') };
 }
 if (root && existsSync(join(root, 'scripts/rer.mjs'))) return { mode: 'vendored', entry: join(root, 'scripts/rer.mjs') };
 return { mode: 'bundled', entry: join(ownRoot, 'bin/rer.mjs') };
}

// Use the same qualification when selecting the controller before any loader
// runs and when supplying the kit to a wrapper that calls the pin's factory.
function needsOwnerInheritance(pin, directory) {
 return pin?.ready && pin.installed === pin.declared && exactVersion.test(pin.installed) && !pin.installed.includes('-') &&
  compareVersions(pin.installed, '0.2.194') >= 0 && compareVersions(pin.installed, '0.2.234') < 0 && unmarkedOwnerKit(directory);
}

export function unmarkedOwnerFactory(root, entry) {
 let directory;
 try { directory = realpathSync(join(root, 'node_modules', packageName)); }
 catch { return false; }
 return entry === join(directory, 'cli/deploy.mjs') && needsOwnerInheritance(pinnedPackage(root), directory);
}

function matchesOnboarding(directory, name, digest) {
 const path = join(directory, 'onboarding', name);
 try {
  const file = lstatSync(path);
  return file.isFile() && file.size <= 64 * 1024 && realpathSync(path) === path &&
   createHash('sha256').update(readFileSync(path)).digest('hex') === digest;
 } catch { return false; }
}

// An old package still owns its launch and adapter. This launcher replaces only
// what it has fixed since: on Linux before 0.2.178, group cleanup that can tell
// zombies from live PIDs; before 0.2.205, the checkout check that refused any
// listener started in the checkout, such as an agent's browser; through
// 0.2.210, socket placement inside the company seal. The trusted deploy entry
// also supplies D1 batching for a compatible released deploy kit, from 0.2.211
// through 0.2.223 its first-install grouping, through 0.2.288 the third try of
// a provider read, through 0.2.217 the Business-bound installer key and, from 0.2.194 through 0.2.221,
// mail.mailbox's settings and a line naming each setting a deploy leaves out.
// Pass the exact physical package location through Node re-execs and the
// detached worker.
export function pinnedEnvironment(root, selected, env, { deployKit = false, dev = false } = {}) {
 const slots = queueSlots(selected, env);
 if (selected.mode === 'bundled') return dev ? preloadFixes(ownRoot, ['subscriptions'], slots, env) : slots;
 const directory = selected.mode === 'package' ? dirname(dirname(selected.entry)) : join(dirname(selected.entry), 'base-cli');
 const fixes = [];
 // Older package and vendored pins describe a restart from inside the checkout.
 if (env.RER_RESTART_FROM && env.RER_RESTART_FROM !== root && needsRestartNote(directory)) fixes.push('restart');
 if (selected.mode === 'vendored') return preloadFixes(directory, fixes, slots, env);
 const pin = pinnedPackage(root), version = pin?.installed;
 if (!exactVersion.test(version)) return slots;
 if (deployKit && version === pin.declared && nativeVersionKit(directory)) fixes.push('native-version');
 // Supply the dev-only subscription close to the released Worker reload plugin.
 if (dev && version === pin.declared && !version.includes('-') &&
     matchesOnboarding(directory, 'development-worker-reload.mjs', '4beadf6738b082cf0605eb83e9eb97b7666e279bcd7890d7ae782a4dc240939e') &&
     matchesOnboarding(directory, 'workerd-drain.mjs', '51bf313abc73529a32b33215bcbc3dc415d1dc02464611de6c20f2ab1a722b98')) fixes.push('subscriptions');
 // Only replace the released parser that rejects UID -2, including on dev --stop.
 if (process.platform === 'darwin' && version === pin.declared && !version.includes('-') && matchesOnboarding(directory, 'process-table.mjs', 'e4c4395532124a622565c29299ac3bd630d6e7590772ee37a480aa83f1e83937')) fixes.push('process-table');
 if (process.platform === 'linux' && compareVersions(version, '0.2.178') < 0) fixes.push('group');
 if (compareVersions(version, '0.2.150') >= 0 && compareVersions(version, '0.2.205') < 0) fixes.push('holder');
 if (compareVersions(version, '0.2.156') >= 0 && compareVersions(version, '0.2.159') < 0) fixes.push('policy');
 if (compareVersions(version, '0.2.159') >= 0 && compareVersions(version, '0.2.208') < 0) fixes.push('firstrun');
 if (env.STARTER_SEALED === '1' && compareVersions(version, '0.2.210') <= 0) fixes.push('socket');
 if (deployKit && version === pin.declared && !version.includes('-') &&
     compareVersions(version, '0.2.190') >= 0 && compatibleDeployKit(directory)) fixes.push('d1-migrations');
 if (deployKit && version === pin.declared && !version.includes('-') && groupingKit(directory)) fixes.push('d1-grouping');
 if (deployKit && version === pin.declared && !version.includes('-') && executorBoundInstallerKit(directory)) fixes.push('installer-key');
 if (deployKit && version === pin.declared && !version.includes('-') && mailSettingsKit(directory)) fixes.push('mail-settings');
 if (deployKit && version === pin.declared && !version.includes('-') && providerReadKit(directory)) fixes.push('provider-reads');
 if (deployKit && needsOwnerInheritance(pin, directory)) fixes.push('owner-inheritance');
 return preloadFixes(directory, fixes, slots, env);
}

function needsRestartNote(directory) {
 let source;
 try { source = readFileSync(join(directory, 'cli/local-run.mjs'), 'utf8'); } catch { return false; }
 return source.includes('export function lifetimeNote(') && !source.includes('RER_RESTART_FROM');
}

function preloadFixes(directory, fixes, slots, env) {
 if (!fixes.length) return slots;
 const preload = new URL('./launch/pinned-preload.mjs', import.meta.url);
 preload.searchParams.set('package', directory);
 preload.searchParams.set('fixes', fixes.join(','));
 const option = `--import=${preload.href}`;
 if (env.NODE_OPTIONS?.includes(option)) return slots;
 return { ...slots, NODE_OPTIONS: [env.NODE_OPTIONS, option].filter(Boolean).join(' ') };
}

// A pinned or vendored rer whose job queue still sizes its slots by CPUs (min(3, CPUs/4, RAM/8 GiB): 2 on a 10-core,
// 32 GiB Mac) queued a company's five tool set-ups two at a time. Its queue takes this launcher's memory-sized count as
// its request; the queue shares the largest live request, and config.json or a caller's RER_JOBS_SLOTS still decide.
function queueSlots(selected, env) {
 if (env.RER_JOBS_SLOTS !== undefined || selected.mode === 'bundled') return {};
 const base = selected.mode === 'package' ? dirname(dirname(selected.entry)) : join(dirname(selected.entry), 'base-cli');
 let source;
 try { source = readFileSync(join(base, 'modules/job-queue/config.mjs'), 'utf8'); } catch { return {}; }
 return source.includes('Math.floor(cpus().length / 4)') ? { RER_JOBS_SLOTS: String(defaultSlots()) } : {};
}

// The same fixes for a verb this process runs with the pinned package itself,
// and for every Node process it starts.
export async function adoptPinnedFixes(root, { env = process.env, deployKit = false, dev = false } = {}) {
 const added = pinnedEnvironment(root, dispatcher(root), env, { deployKit, dev });
 Object.assign(env, added);
 if (added.NODE_OPTIONS) await import(/--import=(\S+)$/.exec(added.NODE_OPTIONS)[1]);
}

// Setup with answers uses the launcher's migration diagnostics and the seed's
// own adapter. Older vendored dispatchers also need its absolute-file reader.
export function fileDispatcher(root, args, selected = dispatcher(root)) {
 if (selected.mode === 'bundled') return selected;
 if (selected.mode === 'vendored' && args[0] === 'signin' && args.includes('--mail')) return { mode: 'bundled', entry: join(ownRoot, 'bin/rer.mjs') };
 const index = args.indexOf('--answers');
 const setup = args[0] === 'setup' && index > 0;
 // Released publication scanners through 0.2.178 start Node without --.
 const release = args[0] === 'release' && args.includes('--env-file');
 if (!setup && !release) return selected;
 let version;
 if (selected.mode === 'package') {
  version = pinnedPackage(root).installed;
  if (setup && exactVersion.test(version) && compareVersions(version, ownManifest().version) < 0) return { mode: 'bundled', entry: join(ownRoot, 'bin/rer.mjs') };
 }
 else {
  const inventory = join(root, 'scripts/base-cli/inventory.json');
  if (existsSync(inventory)) version = JSON.parse(readFileSync(inventory, 'utf8')).cliVersion;
  else if (!existsSync(join(root, 'scripts/base-cli/cli/main.mjs'))) return selected;
 }
 if (setup && !isAbsolute(args[index + 1] ?? '')) return selected;
 if (version && (setup ? compareVersions(version, '0.2.169') >= 0 : compareVersions(version, '0.2.178') > 0)) return selected;
 return { mode: 'bundled', entry: join(ownRoot, 'bin/rer.mjs') };
}

// A checkout pinned to an older rer package would refuse a verb or flag added
// after its pin ("Unsupported flag"): rer signin --as from 0.2.173, signin --mail
// from 0.2.155. For rer's own verbs that never run the seed's build, deploy or
// data controller (`newerVerbs`), when the pin's contract lacks the verb or a flag
// given, this package's own dispatcher runs that invocation. Install, setup,
// deploy, dev (dev --as on older pins is persona-pin.mjs's) and every other
// invocation stay the pin's. undefined: the pin runs it.
const newerVerbs = new Set(['signin', 'cloudflare', 'smoke', 'size', 'refresh-base', 'browser-install', 'logs']);
export async function ownEntry(root, args) {
 if (!newerVerbs.has(args[0])) return undefined;
 const pin = root ? pinnedPackage(root) : undefined;
 if (!pin?.ready || !exactVersion.test(pin.installed)) return undefined;
 const location = realpathSync(join(root, 'node_modules', packageName));
 if (location === ownRoot) return undefined;
 // The old mail command can issue an ordinary member link on a stale owner input.
 if (args[0] === 'signin' && args.includes('--mail') &&
     compareVersions(pin.installed.split('-')[0], ownManifest().version.split('-')[0]) <= 0) return join(ownRoot, 'bin/rer.mjs');
 if (compareVersions(pin.installed, ownManifest().version) >= 0) return undefined;
 if (args[0] === 'smoke') return join(ownRoot, 'bin/rer.mjs');
 return await postdatesPin(location, args) ? join(ownRoot, 'bin/rer.mjs') : undefined;
}

// Whether the invocation names a verb or flag this rer accepts and the pinned
// package's own contract does not. Every argument counts, after a -- too: the
// parser reads a known flag there as a wrapper flag.
async function postdatesPin(location, [verb, ...args]) {
 const { checkoutVerbs } = await import('../cli/contract.mjs');
 const mine = checkoutVerbs[verb]?.flags;
 if (!mine) return false;
 let theirs;
 try { theirs = (await import(pathToFileURL(join(location, 'cli/contract.mjs')).href)).checkoutVerbs; }
 catch { return false; }
 if (!theirs) return false;
 if (!theirs[verb]) return true;
 if (verb === 'refresh-base' && args.includes('--copy') && !args.includes('--ref')) return true;
 return args.some(arg => mine.includes(arg) && !(theirs[verb].flags ?? []).includes(arg));
}
