// Run an invocation in this process, normally with the checkout's own rer. A pinned
// package runs it with its own rer command, so launching is its own too. A
// vendored or bundled dispatcher runs it exactly as `node scripts/rer.mjs ...`
// would from the project root: process.argv[1] is that file, so its Node-pin
// re-exec and queued child spawns behave as they do when it is run directly.
// The dispatcher sets process.exitCode itself.
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { dispatcher, fileDispatcher, ownEntry, pinnedPackage } from './checkout.mjs';
import { ownManifest, ownRoot } from './package-info.mjs';
import { handLogin } from './cli/pinned-login.mjs';
import { launcherProvidesPair, withDeployPair } from './cli/deploy-pair.mjs';

export async function delegate(target, args) {
 if (target.root) {
  // A command rer prints is run from the folder this one was, not from the checkout.
  process.env.RER_CALLED_FROM = process.cwd();
  process.chdir(target.root);
  process.env.PWD = process.cwd();
 }
 const selected = target.profile === 'first-party' ? fileDispatcher(target.root, args) : dispatcher(target.root);
 if (args[0] === 'deploy' && args.includes('--help') && selected.mode === 'package' && launcherProvidesPair(target)) {
  const { verbs } = await import(pathToFileURL(join(dirname(selected.entry), '../cli/contract.mjs')));
  const { main } = await import('../cli/main.mjs');
  process.exitCode = await main(args, { helpCommand: withDeployPair(verbs.deploy) });
  return;
 }
 const own = await usesLauncherInstall(target, args) || await usesLauncherDeploy(target, args)
  ? join(ownRoot, 'bin/rer.mjs') : await ownEntry(target.root, args);
 const entry = own ?? selected.launcher ?? selected.entry;
 if (!own && selected.mode !== 'bundled' && target.profile === 'first-party') args = protectPinnedEnvFile(args);
 process.argv = [process.argv[0], entry, ...args];
 // First, so that every check below reads Cloudflare as the pin will.
 if (!own && selected.mode !== 'bundled' && target.profile === 'first-party' && await handLogin(target, args, selected)) return;
 if (!own && selected.mode === 'package' && target.profile === 'first-party' && args[0] === 'deploy' &&
     (await refuseMissingPinnedDeployAnswers(target, args) || await refuseSplitHookMail(target, args) || await settlePinnedAccountName(target, args))) return;
 await import(pathToFileURL(entry).href);
}

// Older launchers still run their custom deploy hooks. Check before handing them the command.
async function refuseMissingPinnedDeployAnswers(target, args) {
 const { compareVersions } = await import('./update/registry.mjs');
 if (compareVersions(pinnedPackage(target.root).installed, ownManifest().version) >= 0) return false;
 const { parse } = await import('../cli/parse.mjs');
 let options;
 try { options = parse(args, target.root); } catch { return false; }
 const { checksFirstDeployAnswers, requireFirstDeployAnswers } = await import('../cli/deploy-answer-preflight.mjs');
 if (!checksFirstDeployAnswers(options)) return false;
 try {
  const { resolveProject } = await import('../cli/project.mjs');
  await requireFirstDeployAnswers(await resolveProject(target.root), options);
 } catch (error) {
  if (error.code !== 'missing_input') return false;
  return reportRefusal(options, error);
 }
 return false;
}

async function reportRefusal(options, error) {
 const out = (await import('../cli/output.mjs')).output(options);
 out.error(error);
 out.result(false, error.exitCode);
 process.exitCode = error.exitCode;
 return true;
}

// An older pin runs its custom hook without the step that lets the hook's saved mail settings follow the owner's.
async function refuseSplitHookMail(target, args) {
 const { compareVersions } = await import('./update/registry.mjs');
 if (compareVersions(pinnedPackage(target.root).installed, ownManifest().version) >= 0) return false;
 const { parse } = await import('../cli/parse.mjs');
 let options;
 try { options = parse(args, target.root); } catch { return false; }
 const { checksFirstDeployAnswers } = await import('../cli/deploy-answer-preflight.mjs');
 if (!checksFirstDeployAnswers(options)) return false;
 const { readDeployEnvFiles } = await import('../modules/deploy-kit/env-file.mjs');
 let file = {};
 // The pin reads the same file next and says what is wrong with it.
 try { if (options.envFile) file = await readDeployEnvFiles(target.root, options.envFiles ?? [options.envFile]); } catch { return false; }
 const { followHookMail } = await import('../cli/deploy-hook-mail.mjs');
 const { output } = await import('../cli/output.mjs'), { RerError } = await import('../cli/errors.mjs'), out = output(options);
 const report = message => options.json ? out.event('warning', { code: 'hook_settings', message }) : out.progress(message + '\n');
 try { await followHookMail({ root: target.root, options, readEnv: () => ({ ...process.env, ...file }), report }); }
 catch (error) { if (error instanceof RerError) return reportRefusal(options, error); throw error; }
 return false;
}

// An older pin reads the account's workers.dev name but can neither name its absence nor register one. The launcher
// settles that first, and takes its flag off the command the pin gets.
async function settlePinnedAccountName(target, args) {
 const { compareVersions } = await import('./update/registry.mjs');
 if (compareVersions(pinnedPackage(target.root).installed, ownManifest().version) >= 0) return false;
 const { parse } = await import('../cli/parse.mjs');
 let options;
 try { options = parse(args, target.root); } catch { return false; }
 try {
  const { resolveProject } = await import('../cli/project.mjs'), { output } = await import('../cli/output.mjs');
  await (await import('../cli/account-name.mjs')).settleAccountName(await resolveProject(target.root), options, output(options));
 } catch (error) {
  const { RerError } = await import('../cli/errors.mjs');
  // The pin reads its own adapter and inputs next and says what is wrong with them.
  if (!(error instanceof RerError) || !error.code.startsWith('workers_subdomain_')) return false;
  return reportRefusal(options, error);
 }
 const flag = process.argv.indexOf('--workers-dev-name');
 if (flag > 0) process.argv.splice(flag, 2);
 return false;
}

// A pinned dispatcher can re-exec Node without its option terminator. Node
// 22.20 scans even script arguments for --env-file. These first-party verbs
// accept wrapper flags after a pnpm-style separator, so it also protects the
// pin's child invocations. Independent commands own everything after --.
function protectPinnedEnvFile(args) {
 const file = args.indexOf('--env-file');
 if (!['deploy', 'signin', 'smoke'].includes(args[0]) || file < 0 || !args[file + 1] || args[file + 1].startsWith('--')) return args;
 const separator = args.indexOf('--');
 if (separator >= 0 && separator < file) return args;
 const protectedArgs = [...args];
 if (separator >= 0) protectedArgs.splice(separator, 1);
 protectedArgs.splice(file, 0, '--');
 return protectedArgs;
}

// Older package pins hard-code @latest in the install hints. The outer
// launcher can do the same frozen install with the seed's pinned pnpm.
async function usesLauncherInstall(target, args) {
 if (args[0] !== 'install' || target.profile !== 'first-party') return false;
 const pin = pinnedPackage(target.root);
 if (!pin?.ready) return false;
 const { exactVersion } = await import('../cli/package-mode.mjs');
 if (!exactVersion.test(pin.installed)) return false;
 const { compareVersions } = await import('./update/registry.mjs');
 return compareVersions(pin.installed, '0.2.163') < 0;
}

// The first rer whose --remove says what it would delete (--dry-run) and saves each database first.
const REMOVE_SAVES_SINCE = '0.2.283';

// A normal hosted deploy can use a newer controller from the launcher with
// the seed's pinned adapter and build dependencies.
async function usesLauncherDeploy(target, args) {
 if (args[0] !== 'deploy' || target.profile !== 'first-party') return false;
 const pin = pinnedPackage(target.root);
 if (!pin?.ready) return false;
 const { exactVersion } = await import('../cli/package-mode.mjs');
 if (!exactVersion.test(pin.installed)) return false;
 const { compareVersions } = await import('./update/registry.mjs');
 // An unreleased launcher and a released checkout may have the same core
 // version but different mail-input capabilities.
 const version = ownManifest().version;
 if (compareVersions(pin.installed.split('-')[0], version.split('-')[0]) > 0) return false;
 // A parse or project error must never fall through to a pin that trusts
 // a stale predecessor. Let this launcher's dispatcher validate the command.
 if (args.includes('--put-back')) return true;
 const { parse } = await import('../cli/parse.mjs');
 try {
  const options = parse(args, target.root);
  if (options.answers && compareVersions(pin.installed, version) < 0) return true;
  // The launcher checks the deployment identity when applying trust. Older pins also need pairing help.
  if (options.pair) return !options.help || launcherProvidesPair(target);
  // A pin that keeps no pairing has no --unpair or --business to refuse or apply.
  if ((options.unpair || options.business) && !options.help && compareVersions(pin.installed, version) < 0) return true;
  if (options.help || options.site || options.demo || options.platform === 'container') return false;
  // Removal builds nothing and runs no seed code: it reads the records this checkout's deploys left.
  if (options.remove) return compareVersions(pin.installed.split('-')[0], REMOVE_SAVES_SINCE) < 0;
  const changing = options.setSecret ?? options.unsetSecret ?? options.rotateSecret ?? options.reopenInstallationKey;
  const legacyRelay = changing && compareVersions(pin.installed, '0.2.153') < 0;
  if (legacyRelay) {
   const names = changing.split(',');
   if (!names.includes('MAIL_RELAY_URL') && !names.includes('TEXT_RELAY_URL')) {
    const { readDeployEnvFiles } = await import('../modules/deploy-kit/env-file.mjs');
    const file = options.envFile ? await readDeployEnvFiles(target.root, options.envFiles ?? [options.envFile]) : {};
    if ((options.setSecretValues?.MAIL_PROVIDER ?? file.MAIL_PROVIDER ?? process.env.MAIL_PROVIDER)?.trim() !== 'rer') return false;
   }
  }
  // Load the seed the way its own dispatcher does. Custom hooks keep their
  // pin's module resolution even when we delegate in this same process.
  const pinnedDispatcher = dispatcher(target.root);
  if (pinnedDispatcher.mode !== 'package') return false;
  const { resolveProject } = await import(pathToFileURL(join(dirname(pinnedDispatcher.entry), '../cli/project.mjs')));
  const { pinnedOwnerController } = await import('../cli/deploy-controller.mjs');
  const { adapter } = await resolveProject(target.root);
  if (options.versionOnly && adapter?.deploy?.acceptsPutBackVersion === true) return true;
  if (changing && !legacyRelay) return adapter?.deploy?.usesOwnerDeployKit === true || adapter?.deploy?.acceptsPutBackVersion === true;
  return !changing && !options.versionOnly && adapter?.deploy?.usesOwnerDeployKit === true
    || await pinnedOwnerController(target.root, adapter?.deploy);
 } catch {
  // Let the checkout's command handle its own adapter and input errors.
  return false;
 }
}
