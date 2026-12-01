// Run an invocation in this process, normally with the checkout's own rer. A pinned
// package runs it with its own rer command, so launching is its own too. A
// vendored or bundled dispatcher runs it exactly as `node scripts/rer.mjs ...`
// would from the project root: process.argv[1] is that file, so its Node-pin
// re-exec and queued child spawns behave as they do when it is run directly.
// The dispatcher sets process.exitCode itself.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { dispatcher, pinnedPackage } from './checkout.mjs';
import { ownRoot } from './package-info.mjs';

export async function delegate(target, args) {
 const { entry, launcher } = await legacyRelayDeploy(target, args)
  ? { entry: join(ownRoot, 'bin/rer.mjs') }
  : dispatcher(target.root);
 if (target.root) process.chdir(target.root);
 process.argv = [process.argv[0], launcher ?? entry, ...args];
 await import(pathToFileURL(launcher ?? entry).href);
}

// 0.2.153 introduced shared relay binding. A relay deploy from an older
// release uses this launcher's controller with the checkout's pinned adapter
// and dependencies. The ordinary dispatcher handles the other invocations.
async function legacyRelayDeploy(target, args) {
 if (args[0] !== 'deploy' || target.profile !== 'first-party') return false;
 const pin = pinnedPackage(target.root);
 if (!pin?.ready) return false;
 const { exactVersion } = await import('../cli/package-mode.mjs');
 if (!exactVersion.test(pin.installed)) return false;
 const { compareVersions } = await import('./update/registry.mjs');
 if (compareVersions(pin.installed, '0.2.153') >= 0) return false;
 const { parse } = await import('../cli/parse.mjs');
 const { readDeployEnvFile } = await import('../modules/deploy-kit/env-file.mjs');
 try {
  const options = parse(args, target.root);
  if (options.help || options.site || options.demo || options.platform === 'container' ||
      options.remove || options.reopenInstallationKey) return false;
  const secretNames = (options.setSecret ?? options.unsetSecret ?? options.rotateSecret)?.split(',');
  if (secretNames?.some(name => name === 'MAIL_RELAY_URL' || name === 'TEXT_RELAY_URL')) return true;
  const values = options.envFile ? await readDeployEnvFile(target.root, options.envFile) : {};
  return (options.setSecretValues?.MAIL_PROVIDER ?? values.MAIL_PROVIDER ?? process.env.MAIL_PROVIDER)?.trim() === 'rer';
 } catch {
  // The pinned command reports its normal validation error.
  return false;
 }
}
