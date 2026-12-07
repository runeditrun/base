import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { patchedDeployKitFiles } from './pinned-deploy-kit.mjs';

// `package` is the pinned package's physical directory; `fixes` names what this
// launcher supplies to it (see pinnedEnvironment in ../checkout.mjs).
const options = new URL(import.meta.url).searchParams;
const directory = options.get('package'), fixes = new Set((options.get('fixes') ?? '').split(','));
const pinned = file => pathToFileURL(join(directory, 'onboarding', file)).href;
const pinnedGroup = pinned('owned-group.mjs'), pinnedDiagnostics = pinned('process-diagnostics.mjs');
const pinnedPolicy = pathToFileURL(join(directory, 'modules', 'job-queue', 'policy.mjs')).href;
const pinnedSocket = new URL('socket-path.mjs', pinnedPolicy).href;
const diagnostics = new URL('./pinned-diagnostics.mjs', import.meta.url);
diagnostics.searchParams.set('pinned', pinnedDiagnostics);
const policy = new URL('./pinned-policy.mjs', import.meta.url);
policy.searchParams.set('pinned', pinnedPolicy);
const pinnedScope = pinned('development-file-scope.mjs'), pinnedRuntime = pinned('development-runtime.mjs');
const scope = new URL('./pinned-file-scope.mjs', import.meta.url);
scope.searchParams.set('pinned', pinnedScope);
const pinnedDeployExports = new Map([
 ['@runeditrun/rer/deploy', 'deploy.mjs'],
 // The old hook still reports classified errors to the current dispatcher.
 ['@runeditrun/rer/errors', 'errors.mjs'],
]);
const deployKit = new Map(fixes.has('d1-migrations') ? patchedDeployKitFiles.map(path => [
 pathToFileURL(join(directory, path)).href, new URL(`../../${path}`, import.meta.url).href,
]) : []);

const target = (specifier, parent) => { try { return new URL(specifier, parent).href; } catch { return undefined; } };
function replaceDeployKit(resolved) {
 const url = deployKit.get(resolved.url);
 return url ? { ...resolved, url, shortCircuit: true } : resolved;
}

export function resolve(specifier, context, nextResolve) {
 if (fixes.has('deploy') && pinnedDeployExports.has(specifier)) {
  const file = pinnedDeployExports.get(specifier), pinnedFile = pathToFileURL(join(directory, 'cli', file)).href;
  const replace = resolved => resolved.url === pinnedFile
   ? { url: new URL(`../../cli/${file}`, import.meta.url).href, shortCircuit: true } : resolved;
  const resolved = nextResolve(specifier, context);
  // Before Node 22.15 these hooks run async (modules.register) and nextResolve returns a promise.
  return typeof resolved.then === 'function' ? resolved.then(replace) : replace(resolved);
 }
 if (fixes.has('group') && specifier === './owned-group.mjs' && target(specifier, context.parentURL) === pinnedGroup) {
  return { url: new URL('../../onboarding/owned-group.mjs', import.meta.url).href, shortCircuit: true };
 }
 if (fixes.has('holder') && specifier.endsWith('process-diagnostics.mjs') && target(specifier, context.parentURL) === pinnedDiagnostics) {
  return { url: diagnostics.href, shortCircuit: true };
 }
 if (fixes.has('policy') && specifier.endsWith('policy.mjs') && target(specifier, context.parentURL) === pinnedPolicy) {
  return { url: policy.href, shortCircuit: true };
 }
 if (fixes.has('socket') && specifier.endsWith('socket-path.mjs') && target(specifier, context.parentURL) === pinnedSocket) {
  return { url: new URL('../../modules/job-queue/socket-path.mjs', import.meta.url).href, shortCircuit: true };
 }
 if (fixes.has('firstrun') && specifier === './development-file-scope.mjs' && context.parentURL === pinnedRuntime) {
  return { url: scope.href, shortCircuit: true };
 }
 const resolved = nextResolve(specifier, context);
 if (!deployKit.size) return resolved;
 // Node 22 provides the same resolver with async loader hooks before 22.15.
 return typeof resolved.then === 'function' ? resolved.then(replaceDeployKit) : replaceDeployKit(resolved);
}
