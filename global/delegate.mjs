// Run an invocation in this process, normally with the checkout's own rer. A pinned
// package runs it with its own rer command, so launching is its own too. A
// vendored or bundled dispatcher runs it exactly as `node scripts/rer.mjs ...`
// would from the project root: process.argv[1] is that file, so its Node-pin
// re-exec and queued child spawns behave as they do when it is run directly.
// The dispatcher sets process.exitCode itself.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { dispatcher, pinnedPackage } from './checkout.mjs';
import { ownManifest, ownRoot } from './package-info.mjs';

export async function delegate(target, args) {
 const { entry, launcher } = await usesLauncherDeploy(target, args)
  ? { entry: join(ownRoot, 'bin/rer.mjs') }
  : dispatcher(target.root);
 if (target.root) process.chdir(target.root);
 process.argv = [process.argv[0], launcher ?? entry, ...args];
 await import(pathToFileURL(launcher ?? entry).href);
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
  return !(options.help || options.site || options.demo || options.platform === 'container' ||
      options.remove || options.setSecret || options.unsetSecret || options.rotateSecret || options.reopenInstallationKey);
 } catch {
  // The pinned command reports its normal validation error.
  return false;
 }
}
