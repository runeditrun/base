import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { groupingFiles, installerKeyFiles, mailSettingsFiles, nativeVersionFiles, ownerKit, patchedDeployKitFiles, providerReadFiles } from './pinned-deploy-kit.mjs';

// `package` is the pinned package's physical directory; `fixes` names what this
// launcher supplies to it (see pinnedEnvironment in ../checkout.mjs).
const options = new URL(import.meta.url).searchParams;
const directory = options.get('package'), fixes = new Set((options.get('fixes') ?? '').split(','));
const pinned = file => pathToFileURL(join(directory, 'onboarding', file)).href;
const pinnedGroup = pinned('owned-group.mjs'), pinnedDiagnostics = pinned('process-diagnostics.mjs');
const pinnedTable = pinned('process-table.mjs');
const table = new URL('../../onboarding/process-table.mjs', import.meta.url);
table.searchParams.set('package', directory);
const pinnedServer = pathToFileURL(join(directory, 'cli', 'managed-server.mjs')).href;
const pinnedPolicy = pathToFileURL(join(directory, 'modules', 'job-queue', 'policy.mjs')).href;
const pinnedSocket = new URL('socket-path.mjs', pinnedPolicy).href;
const diagnostics = new URL('./pinned-diagnostics.mjs', import.meta.url);
diagnostics.searchParams.set('pinned', pinnedDiagnostics);
const policy = new URL('./pinned-policy.mjs', import.meta.url);
policy.searchParams.set('pinned', pinnedPolicy);
const pinnedScope = pinned('development-file-scope.mjs'), pinnedRuntime = pinned('development-runtime.mjs');
const scope = new URL('./pinned-file-scope.mjs', import.meta.url);
scope.searchParams.set('pinned', pinnedScope);
const deployKit = new Map([...fixes.has('d1-migrations') ? patchedDeployKitFiles : [], ...fixes.has('d1-grouping') ? groupingFiles : [],
 ...fixes.has('native-version') ? nativeVersionFiles : [], ...fixes.has('installer-key') ? installerKeyFiles : [], ...fixes.has('provider-reads') ? providerReadFiles : []]
 .map(path => [pathToFileURL(join(directory, path)).href, new URL(`../../${path}`, import.meta.url).href]));
if (fixes.has('owner-inheritance')) {
 // Keep the pin's deploy command and any wrapper on one kit, including its
 // offline-plan and cancellation scopes, even in a pnpm child.
 deployKit.set(pathToFileURL(join(directory, ownerKit)).href, new URL('../../' + ownerKit, import.meta.url).href);
}
// mail.mailbox's settings and the left-out line: this launcher's mail inputs, and its setting kinds over the pin's own
// declaration loading (pinned-deploy-settings.mjs).
const [mailInputs, deploySettings] = mailSettingsFiles.map(path => pathToFileURL(join(directory, path)).href);
const settings = new URL('./pinned-deploy-settings.mjs', import.meta.url);
settings.searchParams.set('pinned', deploySettings);
const mailSettings = new Map(fixes.has('mail-settings') ? [[mailInputs, new URL('../../modules/deploy-kit/mail-inputs.mjs', import.meta.url).href], [deploySettings, settings.href]] : []);

const target = (specifier, parent) => { try { return new URL(specifier, parent).href; } catch { return undefined; } };
function replaceDeployKit(resolved) {
 const url = deployKit.get(resolved.url) ?? mailSettings.get(resolved.url);
 return url ? { ...resolved, url, shortCircuit: true } : resolved;
}

export function resolve(specifier, context, nextResolve) {
 if (fixes.has('restart') && specifier === './local-run.mjs' && context.parentURL === pinnedServer) {
  const url = new URL('./pinned-local-run.mjs', import.meta.url);
  url.searchParams.set('pinned', new URL(specifier, pinnedServer).href);
  return { url: url.href, shortCircuit: true };
 }
 if (fixes.has('process-table')) {
  if (specifier.endsWith('process-table.mjs') && target(specifier, context.parentURL) === pinnedTable) return { url: table.href, shortCircuit: true };
  // Keep the pin's own failure registry so it recognises busy errors from this table.
  if (context.parentURL === table.href && specifier === './failures.mjs') return { url: pinned('failures.mjs'), shortCircuit: true };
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
 if (fixes.has('subscriptions') && (
  (specifier === './development-worker-reload.mjs' && context.parentURL === pinnedRuntime) ||
  (specifier === './workerd-websockets.mjs' && context.parentURL === pinned('workerd-drain.mjs'))
 )) {
  const url = new URL('./pinned-subscriptions.mjs', import.meta.url);
  url.searchParams.set('pinned', pinned('development-worker-reload.mjs'));
  return { url: url.href, shortCircuit: true };
 }
 if (fixes.has('firstrun') && specifier === './development-file-scope.mjs' && context.parentURL === pinnedRuntime) {
  return { url: scope.href, shortCircuit: true };
 }
 const resolved = nextResolve(specifier, context);
 if (!deployKit.size && !mailSettings.size) return resolved;
 // Node 22 provides the same resolver with async loader hooks before 22.15.
 return typeof resolved.then === 'function' ? resolved.then(replaceDeployKit) : replaceDeployKit(resolved);
}
