// Run an invocation in this process, normally with the checkout's own rer. A pinned
// package runs it with its own rer command, so launching is its own too. A
// vendored or bundled dispatcher runs it exactly as `node scripts/rer.mjs ...`
// would from the project root: process.argv[1] is that file, so its Node-pin
// re-exec and queued child spawns behave as they do when it is run directly.
// The dispatcher sets process.exitCode itself.
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { dispatcher, pinnedPackage } from './checkout.mjs';
import { ownManifest, ownRoot } from './package-info.mjs';
import { miniflareReuseEnv } from '../onboarding/miniflare-reuse.mjs';

export async function delegate(target, args) {
 if (target.root) process.chdir(target.root);
 // A checkout's pinned rer, whatever its version, starts Wrangler with one workerd per local D1 run; this launcher's preload keeps one.
 process.env.NODE_OPTIONS = miniflareReuseEnv(process.env).NODE_OPTIONS;
 const { entry, launcher } = await usesLauncherInstall(target, args) || await usesLauncherDeploy(target, args)
  ? { entry: join(ownRoot, 'bin/rer.mjs') }
  : dispatcher(target.root);
 process.argv = [process.argv[0], launcher ?? entry, ...args];
 await import(pathToFileURL(launcher ?? entry).href);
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

// A normal hosted deploy can use a newer controller from the launcher with
// the seed's pinned adapter and build dependencies.
async function usesLauncherDeploy(target, args) {
 if (args[0] !== 'deploy' || target.profile !== 'first-party') return false;
 const pin = pinnedPackage(target.root);
 if (!pin?.ready) return false;
 const { exactVersion } = await import('../cli/package-mode.mjs');
 if (!exactVersion.test(pin.installed)) return false;
 const { compareVersions } = await import('./update/registry.mjs');
 if (compareVersions(pin.installed, ownManifest().version) >= 0) return false;
 const { parse } = await import('../cli/parse.mjs');
 try {
  const options = parse(args, target.root);
  if (options.help || options.site || options.demo || options.platform === 'container' ||
      options.remove || options.reopenInstallationKey) return false;
  const changing = options.setSecret ?? options.unsetSecret ?? options.rotateSecret;
  if (changing) {
   if (compareVersions(pin.installed, '0.2.153') >= 0) return false;
   const names = changing.split(',');
   if (!names.includes('MAIL_RELAY_URL') && !names.includes('TEXT_RELAY_URL')) {
    const { readDeployEnvFile } = await import('../modules/deploy-kit/env-file.mjs');
    const file = options.envFile ? await readDeployEnvFile(target.root, options.envFile) : {};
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
  return await pinnedOwnerController(target.root, adapter?.deploy);
 } catch {
  // Let the checkout's command handle its own adapter and input errors.
  return false;
 }
}
