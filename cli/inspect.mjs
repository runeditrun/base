import { rerInvocation, shared } from './shared.mjs';
import { deployVariableClause } from './deploy-variables.mjs';
import { browserDoctor } from './browser-runtime.mjs';
import { dependencyDoctor } from './dependency-doctor.mjs';
import { inventory } from './export.mjs';
import { lstat, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { delimiter, dirname, resolve } from 'node:path';
import { authoringVerbs, aliases, browserInstallVerb, cloudflareVerb, demoVerb, logsVerb, pins, requiredHooks, serverDefaults, signinVerb, sizeVerb, smokeVerb, verbs, releaseFlags } from './contract.mjs';
import { runningVersion } from './version.mjs';
import { contained, readPackage } from './project.mjs';
import { missing } from './errors.mjs';
import { projectNodePin } from './node-runtime-discovery.mjs';
import { localSettingKeys, requiredLocalSettings } from './settings.mjs';
import { localAiDiagnostics } from './ai-local.mjs';
import { authCopyClauses } from './auth-copy.mjs';
import { cacheWarnings } from './cache-doctor.mjs';
import { deployedMain } from './deploy-config.mjs';
import { declaredCrons } from './scheduled.mjs';
import { commandArgv, commandLine, declaredPackage, exactVersion, lockedPackage, packageName, vendoredPaths } from './package-mode.mjs';
import { vendoredCalls } from './package-calls.mjs';
import { doorProtocol } from './door.mjs';
import { savedOrigin } from './door-mode.mjs';
import { probePnpm } from './pnpm-probe.mjs';
import { deliveryDeclarationClauses } from './delivery-declarations.mjs';
import { checkoutPlaceholderMarks } from './placeholder-mark.mjs';
import { contractStatusClauses } from './contract-status.mjs';
import { hostedExportCommand } from './hosted-export-command.mjs';
import { agentSurfaceClauses } from './agent-surface.mjs';
import { sizeCheckClauses } from './size/clauses.mjs';
import { checkoutProjectHashProblems } from '../edition-authoring/project-hashes.mjs';

function matchesAlias(pkg, alias, verb) {
 const packaged = declaredPackage(pkg) !== undefined, actual = pkg.scripts?.[alias];
 return actual === commandLine(verb, packaged) || actual === commandLine(verb, packaged, { legacyVendored: true });
}

// cliVersion: the rer version of the code answering (absent for a vendored copy
// too old to record one). defaults: what a server start applies when the person
// sets nothing.
export async function describe(project) {
 const pkg = await readPackage(project.root), cliVersion = runningVersion(), versioned = cliVersion ? { cliVersion } : {};
 const defaults = { serverLimit: serverDefaults.serverLimit, idleSeconds: serverDefaults.idleSeconds };
 const seed = await readSeedMetadata(project.root);
 const regional = seed?.regionalSetup ? { regionalSetup: seed.regionalSetup } : {};
 if (project.profile === 'independent') return {
  contractVersion: 1, ...versioned, profile: 'independent', ...regional, defaults, pins: {}, aliases: {},
  verbs: Object.fromEntries(Object.entries(project.descriptor.commands).map(([verb, declaration]) => [verb, { flags: ['--help', '--cwd', '--non-interactive', '--json', ...(['install','setup','build','verify','dev','preview','deploy','export','import'].includes(verb)?['--no-queue']:[]), '--'], effects: declaration.effects }])),
 };
 const capabilities = project.adapter?.verbs ?? {};
 return { contractVersion: 1, ...versioned, profile: 'first-party', ...regional, defaults, pins: { node: pkg.engines?.node, pnpm: pkg.packageManager?.replace(/^pnpm@/, '') },
  verbs: Object.fromEntries(Object.entries(capabilities).map(([verb, capability]) => {
   const adapterEffects = capability.effects;
   const operationsEffects = project.descriptor.commands?.[verb]?.effects;
   const effects = typeof adapterEffects === 'string' && adapterEffects.trim()
    ? adapterEffects
    : typeof operationsEffects === 'string' && operationsEffects.trim()
     ? operationsEffects
     : verbs[verb]?.effects ?? 'Produce releases; keygen writes a public anchor and, on success, its private key to non-terminal stdout; sign writes a detached signature and prints (but does not execute) the GitHub upload command; receipt verifies against local anchors offline.';
   return [verb, { flags: (verbs[verb]?.flags ?? releaseFlags).filter(flag => capability.flags?.includes(flag)), effects }];
  }).concat(capabilities.dev?.flags?.includes('--demo') ? [['demo', { flags: demoVerb.flags.filter(flag => capabilities.dev.flags.includes(flag)), effects: demoVerb.effects }]] : [])
   // rer signin is rer's own: any seed it can deploy, it can sign the owner in to.
   .concat(Object.entries(authoringVerbs))
   .concat(capabilities.deploy ? [['signin', { flags: signinVerb.flags, effects: signinVerb.effects }]] : [])
   .concat(capabilities.deploy ? [['cloudflare', { flags: cloudflareVerb.flags, effects: cloudflareVerb.effects }]] : [])
   .concat(capabilities.deploy ? [['smoke', { flags: smokeVerb.flags, effects: smokeVerb.effects }]] : [])
   // So is rer size: it reads migrations, whatever the seed declares.
   .concat([['size', { flags: sizeVerb.flags, effects: sizeVerb.effects }]])
   .concat([['browser-install', { flags: browserInstallVerb.flags, effects: browserInstallVerb.effects }]])
   .concat(capabilities.dev || capabilities.preview ? [['logs', { flags: logsVerb.flags, effects: logsVerb.effects }]] : [])),
  aliases: Object.fromEntries(Object.entries(aliases).filter(([alias, verb]) => matchesAlias(pkg, alias, verb))),
  local: { state: project.adapter?.state, settings: project.adapter?.settings ?? [], installerState: '.seed/installer', ...await localState(project), origin: await savedOrigin(project), ...(project.adapter?.devIdentity ? { devIdentity: true, devKey: '.rer/local/dev-key.env' } : {}) },
  // This pin serves a checkout through the machine's front door (rer door).
  door: { protocol: doorProtocol },
  browser: await browserDoctor(project.root, project.adapter?.browser),
 };
}

async function readSeedMetadata(root) {
 try {
  const path = await contained(root, 'seed.json', { optional: true });
  if ((await lstat(path)).isFile()) return JSON.parse(await readFile(path, 'utf8'));
 } catch { /* Optional metadata cannot prevent inspection of commands. */ }
}

// prepared: local setup has completed (the private settings file holds the
// owner, the origin and every required generated or supplied secret).
// ownerSaved: that file already holds the owner email, which a later setup keeps.
async function localState(project) {
 const settings = project.adapter?.hooks?.secrets ?? {}, unprepared = { prepared: false, ownerSaved: false };
 let values;
 try {
  const text = await readFile(await contained(project.root, settings.file ?? '.dev.vars'), 'utf8');
  values = settings.format === 'json' ? JSON.parse(text) : (await shared('local/environment.mjs')).localVariables(text);
 } catch { return unprepared; }
 if (!values || typeof values !== 'object' || Array.isArray(values)) return unprepared;
 if (project.adapter?.setup && !project.setupManifest) {
  const { loadInstallerSeed } = await shared('setup-manifest.mjs');
  try { project.setupManifest = (await loadInstallerSeed(project.root, project.adapter)).manifest; } catch { return unprepared; }
 }
 return { prepared: requiredLocalSettings(project, values).length === 0, ownerSaved: Boolean(values[localSettingKeys(project).email]) };
}

export async function check(project, explicitProfile) {
 const clauses = [], add = (id, ok, message) => clauses.push({ id, ok: Boolean(ok), ...(!ok ? { message } : {}) });
 // A warning, never a failing clause: live run sites redeploy while seeds keep Base's mark.
 let placeholderMarks = [];
 for (const problem of checkoutProjectHashProblems(project.root)) add('delivery.project-hashes', false, problem);
 clauses.push(...await deliveryDeclarationClauses(project.root));
 clauses.push(await deployVariableClause(project.root, project.adapter));
 clauses.push(...await agentSurfaceClauses(project.root));
 clauses.push(...await sizeCheckClauses(project.root, project.adapter));
 for (const command of project.commands) add('SC-10.inputs.' + command.name, command.available, `Restore the declared inputs for ${command.name}.`);
 for (const loop of project.descriptor.loops ?? []) add('SC-10.loop.' + loop.id, !loop.required || loop.enabled, `Enable the required ${loop.id} loop or correct its declaration.`);
 if (project.profile === 'first-party' || explicitProfile === 'first-party') {
  const adapter = project.adapter, pkg = await readPackage(project.root), marker = project.descriptor.seedContract;
  // Package mode (an @runeditrun/rer pin) and vendored mode differ only in
  // where rer comes from: the command targets and the source clauses below.
  const packaged = declaredPackage(pkg) !== undefined;
  add('SC-09.profile', marker?.version === 1 && marker?.profile === 'first-party', 'Restore OPERATIONS v2 seedContract version 1, profile first-party and the adapter pointer.');
  add('SC-01.adapter', adapter?.version === 1, 'Export commandAdapter version 1 from scripts/installer/local.mjs.');
  for (const hook of requiredHooks) add('SC-01.hook.' + hook, adapter?.[hook] ?? adapter?.hooks?.[hook], `Missing ${hook} hook/inventory; adopt the shared command adapter with a real ${hook} target.`);
  for (const [verb, definition] of Object.entries({ ...verbs, release: { flags: releaseFlags } })) {
   const declaration = project.descriptor.commands[verb];
   add('SC-01.verb.' + verb, declaration && adapter?.verbs?.[verb], `Missing ${verb}; declare it in OPERATIONS and expose its shared implementation.`);
   for (const flag of definition.flags) add('SC-01.flag.' + verb + '.' + flag.slice(2), adapter?.verbs?.[verb]?.flags?.includes(flag), `Missing ${verb} ${flag}; restore the shared implementation supporting this flag.`);
   const argv = commandArgv(verb, packaged);
   const actual = declaration?.argv?.join('\0');
   const legacy = commandArgv(verb, packaged, { legacyVendored: true }).join('\0');
   add('SC-02.target.' + verb, actual === argv.join('\0') || actual === legacy, `Declare ${verb} argv as ${argv.join(' ')}.`);
  }
  for (const [alias, verb] of Object.entries(aliases)) add('SC-02.alias.' + alias, matchesAlias(pkg, alias, verb), `Set package script ${alias} to ${commandLine(verb, packaged)}.`);
  add('SC-02.install-lifecycle', !pkg.scripts?.install, 'Remove the install lifecycle alias; use deps or frozen pnpm install.');
  let nodeFile; try { nodeFile = (await readFile(resolve(project.root, '.node-version'), 'utf8')).trim(); } catch {}
  add('SC-02.node-file', nodeFile === pins.node, `Set .node-version to ${pins.node}.`);
  add('SC-02.node-engine', pkg.engines?.node === pins.node, `Pin package.json engines.node to ${pins.node}.`);
  add('SC-02.pnpm', pkg.packageManager === `pnpm@${pins.pnpm}`, `Pin packageManager to pnpm@${pins.pnpm}.`);
  if (packaged) for (const [id, ok, message] of await packageClauses(project.root, pkg)) add(id, ok, message);
  // Vendored mode: the copy and its recorded inventory.
  else {
  for (const path of ['scripts/rer.mjs', 'scripts/base-cli/inventory.json', 'scripts/base-onboarding/adapter.mjs']) {
   let exists = false; try { await contained(project.root, path); exists = true; } catch {}
   add('SC-01.portable.' + path, exists, `Restore portable source ${path} through the documented export tool.`);
  }
  try {
   const record = JSON.parse(await readFile(resolve(project.root, 'scripts/base-cli/inventory.json'), 'utf8'));
   for(const name of ['production-runtime.mjs','production-options.mjs','production-plan.mjs','production-modules.mjs','project-vite.mjs','operator-install.mjs','operator-prerequisites.mjs','command-recovery.mjs','queue.mjs','queued-entry.mjs','commands.mjs','process-scope.mjs'])
    add('SC-12.onboarding.'+name,record.onboardingFiles?.[name],`Restore the required onboarding/queue source ${name}.`);
   for(const [path,source]of Object.entries(record.onboardingFiles??{})){
    let exact=false;try{const local=await contained(project.root,'scripts/base-onboarding/'+path);exact=createHash('sha256').update(await readFile(local)).digest('hex')===source.sha256;}catch{}
    add('SC-12.onboarding-inventory.'+path,exact,`Restore stale or missing shared execution source ${path}.`);
   }
   const actual=await inventory(resolve(project.root,'scripts/base-cli'));
   add('SC-09.inventory-complete',JSON.stringify(actual)===JSON.stringify(Object.keys(record.files).sort()),'Regenerate the complete portable source inventory.');
   for(const path of ['cli/settings.mjs','cli/bounded.mjs','cli/server-resources.mjs','cli/managed-server.mjs','cli/server-registry.mjs','cli/server-activity.mjs','cli/server-proxy.mjs','cli/preview-cache.mjs','modules/job-queue/cli.mjs','modules/job-queue/config.mjs','modules/job-queue/resources.mjs','modules/job-queue/storage.mjs','modules/job-queue/identity.mjs','modules/job-queue/processes.mjs','modules/job-queue/index.mjs','modules/job-queue/command.mjs','modules/job-queue/supervisor.mjs','modules/job-queue/membership.mjs','modules/job-queue/policy.mjs'])
    add(path.startsWith('cli/')?'SC-11.source.'+path:'SC-12.source.'+path,record.files[path],`Restore required managed lifecycle/queue source ${path}.`);
   for (const [path, source] of Object.entries(record.files)) {
    let exact = false;
    try { const local = await contained(project.root, 'scripts/base-cli/' + path); exact = createHash('sha256').update(await readFile(local)).digest('hex') === source.sha256; } catch {}
    add('SC-01.inventory.' + path, exact, `Restore stale or missing portable CLI source ${path} with the source export tool.`);
   }
  } catch { add('SC-01.inventory', false, 'Restore the deterministic portable CLI source inventory.'); }
  }
  add('SC-08.portability', typeof adapter?.portability?.export === 'function' && typeof adapter?.portability?.import === 'function', 'Adopt the reviewed mainline complete local portability API; archive support remains unavailable until then.');
  if (adapter?.portability?.hostedExport !== undefined) {
   let valid = true;
   try { await hostedExportCommand(project.root, adapter.portability.hostedExport); } catch { valid = false; }
   add('SC-08.hosted-export', valid, 'Declare portability.hostedExport as an argv array naming a relative regular checkout script, without absolute paths, traversal or symlinks.');
  }
  if (adapter?.devIdentity) for (const [id, ok, message] of await devIdentityClauses(project.root, adapter)) add(id, ok, message);
  for (const [id, ok, message] of await authCopyClauses(project.root)) add(id, ok, message);
  clauses.push(...await contractStatusClauses(project.root));
  placeholderMarks = await checkoutPlaceholderMarks(project.root, project.descriptor.project);
 }
 for(const issue of await localAiDiagnostics(project,process.env))add('AI.'+issue.feature,false,issue.code+': '+issue.message);
 return { clauses, ok: clauses.every(clause => clause.ok), placeholderMarks };
}

// Package mode: the exact pin, its lockfile entry, no vendored copy and no
// command still calling one.
async function packageClauses(root, pkg) {
 const declared = declaredPackage(pkg), locked = await lockedPackage(root), clauses = [];
 const patchHash = /\(patch_hash=([^)]*)\)/.exec(locked?.version ?? '')?.[1];
 const patchPath = patchHash ? await rerPatchPath(root, pkg, locked.version, patchHash) : undefined;
 clauses.push(['SC-13.package.pin', pkg.devDependencies?.[packageName] === declared && exactVersion.test(declared), `Pin ${packageName} in devDependencies to an exact version (for example "0.2.0"), not ${JSON.stringify(declared)} or a runtime dependency.`]);
 clauses.push(['SC-13.package.lockfile', locked?.locked && locked.specifier === declared && locked.version === declared, patchHash
  ? `${packageName} is patched locally${patchPath ? ` by ${patchPath}` : ' (see pnpm patchedDependencies metadata)'}. This change belongs upstream in Base; adopt a published rer version containing it and remove the local patch before checking the first-party contract again.`
  : `Run pnpm install so pnpm-lock.yaml locks ${packageName} ${declared}${locked?.version ? ` (it locks ${locked.version})` : ''}.`]);
 for (const path of vendoredPaths) {
  let present = true; try { await lstat(resolve(root, path)); } catch { present = false; }
  clauses.push(['SC-13.package.vendored.' + path, !present, `Remove ${path}: a checkout that pins ${packageName} runs the package, not a vendored copy (node scripts/export-cli.mjs --to-package converts one).`]);
 }
 // Delivery operations, the scripts they run and CI workflows call the package too.
 const calls = await vendoredCalls(root);
 clauses.push(['SC-13.package.calls', !calls.length, `Run pnpm exec rer VERB instead of the removed vendored copy (pnpm install --frozen-lockfile first where nothing has installed yet) in ${calls.length} place${calls.length === 1 ? '' : 's'}:\n${calls.slice(0, 20).join('\n')}${calls.length > 20 ? `\n...and ${calls.length - 20} more` : ''}`]);
 return clauses;
}

// pnpm's lockfile records the selected patch hash and path, including when
// patchedDependencies lives in pnpm-workspace.yaml rather than package.json.
async function rerPatchPath(root, pkg, version, hash) {
 const selector = `${packageName}@${version.split('(')[0]}`;
 let text;
 try { text = await readFile(resolve(root, 'pnpm-lock.yaml'), 'utf8'); } catch {}
 const scalar = value => value.trim().replace(/^(['"])(.*)\1$/, (_, quote, content) => quote === "'" ? content.replace(/''/g, "'") : content);
 const patches = [];
 let reading = false, entry;
 for (const line of (text ?? '').split('\n')) {
  if (line === 'patchedDependencies:') { reading = true; continue; }
  if (!reading || !line.trim()) continue;
  if (/^\S/.test(line)) break;
  const key = /^  (\S.*):\s*$/.exec(line);
  if (key) { entry = { selector: scalar(key[1]) }; patches.push(entry); continue; }
  const field = /^    (hash|path):\s*(.+)$/.exec(line);
  if (entry && field) entry[field[1]] = scalar(field[2]);
 }
 const selected = patches.find(patch => (patch.selector === packageName || patch.selector.startsWith(packageName + '@')) && patch.hash === hash);
 if (selected?.path) return selected.path;
 const declared = pkg.pnpm?.patchedDependencies;
 return declared?.[selector] ?? declared?.[packageName];
}

// Provide the checkout’s pinned pnpm to its managed commands.
export async function tools(root, store, signal) {
 const node = await projectNodePin(root);
 if (node && process.versions.node !== node) throw missing(`Node ${node} is required. Run it with rer, with automatic project runtime selection enabled.`);
 const { ensureProjectPnpm } = await import('./project-pnpm.mjs');
 await ensureProjectPnpm(root, { signal, report: text => store.report?.(text) });
}
// The cached shim runs pnpm on RER_NODE_BINARY: this rer already runs on the checkout's Node (or was re-run on it with
// RER_NODE_BINARY set), so that is the Node it names.
const usePnpm = directory => {
 process.env.RER_NODE_BINARY ??= process.execPath;
 process.env.RER_PNPM_ENTRY = resolve(directory, '..', 'bin', 'pnpm.cjs');
 process.env.PATH = [process.env.PATH, directory, dirname(process.execPath)].filter(value => value !== undefined).join(delimiter);
};

// The deploy kit's trusted build workflow supplies these (modules/deploy-kit/README.md); a person's computer never does.
const buildWorkflowInput = /^RER_(?:PREPARE|DEPLOY)_[A-Z0-9_]+$/;

export async function doctor(project, store, signal) {
 const { inspectOperations } = await import('../operations/operations.mjs');
 const diagnostic = await inspectOperations(project.root);
 const { localVariables } = await shared('local/environment.mjs');
 let values = {}, pnpm, expectedPnpm, stateIssue, stateValid = true;
 const pnpmIssues = [];
 if (project.profile === 'first-party') {
  try { expectedPnpm = await (await import('./project-pnpm.mjs')).projectPnpmPin(project.root); }
  catch (error) { pnpmIssues.push(store.redact(error.message)); }
 }
 if (project.profile === 'first-party') {
  const { selectLocalState } = await shared('local/state.mjs');
  try { await selectLocalState(project.root, project.adapter.state); } catch (error) { stateValid = false; stateIssue = store.redact(error.message); }
 }
 if (project.profile === 'first-party') {
  try {
   const settings = project.adapter?.hooks?.secrets ?? {};
   const file = await contained(project.root, settings.file ?? '.dev.vars');
   const text = await readFile(file, 'utf8');
   const parsed = settings.format === 'json' ? JSON.parse(text) : localVariables(text);
   if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) values = parsed;
  } catch {}
  try { pnpm = await probePnpm(project.root, store, signal); } catch (error) { if (signal?.aborted) throw error; pnpmIssues.push(store.redact(error.message)); }
  // A pnpm rer already provides counts; doctor never fetches one.
  if (expectedPnpm && pnpm !== expectedPnpm) {
   const directory = await (await import('./pnpm-runtime.mjs')).cachedPnpm(expectedPnpm).catch(() => undefined);
   if (directory) { usePnpm(directory); try { pnpm = await probePnpm(project.root, store, signal); pnpmIssues.length = 0; } catch (error) { if (signal?.aborted) throw error; pnpmIssues.push(store.redact(error.message)); } }
  }
 }
 const browser = project.profile === 'first-party' ? await browserDoctor(project.root, project.adapter?.browser) : undefined;
 const aiIssues = await localAiDiagnostics(project,process.env);
 const dependencies=project.profile==='first-party'?await dependencyDoctor(project.root):[];
 const expectedNode = await projectNodePin(project.root);
 const inputs = project.profile === 'first-party' ? requiredLocalSettings(project, values) : [];
 // The operations declaration also lists what a deployment needs, and the inputs a hosted build
 // workflow supplies. Local health needs neither an account nor that workflow: a first-party
 // checkout is ready when its local setup is done (the check `rer dev` makes), and doctor never
 // checks provider access. Deploy inputs are named as optional; workflow inputs not at all.
 const firstParty = project.profile === 'first-party';
 const workflowInputs = firstParty ? diagnostic.missingEnvironment.filter(name => buildWorkflowInput.test(name)) : [];
 const deploymentInputs = firstParty ? diagnostic.missingEnvironment.filter(name => !buildWorkflowInput.test(name) && !inputs.includes(name) && !(typeof values[name] === 'string' && values[name].trim())) : [];
 // A required loop that waits only on inputs a deployment supplies (a hosted mail provider's key, say) is ready for
 // local use: the local app suppresses that delivery. Its inputs are named with the other deploy inputs.
 const deployOnlyLoop = loop => firstParty && loop.status === 'missing-inputs' && (loop.missingEnvironment ?? []).every(name => !inputs.includes(name));
 const loopDeploymentInputs = (diagnostic.loops ?? []).filter(deployOnlyLoop).flatMap(loop => loop.missingEnvironment ?? []);
 if (firstParty) {
  diagnostic.missingEnvironment = diagnostic.missingEnvironment.filter(name => inputs.includes(name));
  diagnostic.ok = diagnostic.commands.every(command => command.available) && !diagnostic.missingEnvironment.length && diagnostic.configuration === 'valid' && (diagnostic.loops ?? []).every(loop => ['ready', 'optional-disabled'].includes(loop.status) || deployOnlyLoop(loop));
  diagnostic.loops = (diagnostic.loops ?? []).map(loop => deployOnlyLoop(loop) ? { ...loop, deploymentOnly: true } : loop);
 }
 const setupNeeded = firstParty ? !(await localState(project)).prepared : false;
 const warnings = project.profile === 'first-party' ? await cacheWarnings(project.root) : [];
 if (firstParty) {
  const variables = await deployVariableClause(project.root, project.adapter);
  if (!variables.ok) warnings.push(`Deployment declaration: ${variables.message}`);
 }
 const dataIssues = stateValid && project.adapter?.localData ? await localDataIssues(project, values, warnings, setupNeeded) : [];
 return { dependencies, warnings, browser, operations: diagnostic, data: { issues: dataIssues }, ok: browser?.ok !== false && !aiIssues.length && !dataIssues.length && dependencies.every(d=>d.ok) && diagnostic.ok && stateValid && !inputs.length && (project.profile !== 'first-party' || (Boolean(expectedPnpm) && process.versions.node === expectedNode && pnpm === expectedPnpm)),
  node: { actual: process.versions.node, expected: expectedNode },
  pnpm: project.profile === 'first-party' ? { actual: pnpm, expected: expectedPnpm ?? null, ...(pnpmIssues.length ? { issue: [...new Set(pnpmIssues)].join('\n') } : {}) } : undefined,
  ai: { issues: aiIssues },
  missingInputs: [...new Set([...diagnostic.missingEnvironment, ...inputs])], deploymentInputs: [...new Set([...deploymentInputs, ...loopDeploymentInputs])], workflowInputs, setupNeeded: setupNeeded || (!firstParty && diagnostic.missingEnvironment.length > 0),
  sources: project.descriptor.environmentSources ?? {}, state: { path: project.adapter?.state, safe: stateValid, ...(stateIssue ? { issue: stateIssue } : {}) }, scope: 'local-inputs-only' };
}

// What the local store should hold and does not, and whether its scheduled work
// has a trigger. Read-only: setup and dev refuse the same losses.
async function localDataIssues(project, values, warnings, setupNeeded) {
 const { lost, pending, notes, found, sealed, missingOwner } = await project.adapter.localData(project.root, values), issues = [...lost];
 const { wayBack, keyWayBack } = await shared('local-data.mjs');
 if (sealed.length) issues.push(`${values.INSTALLATION_KEY ? 'The INSTALLATION_KEY in .dev.vars cannot open' : 'INSTALLATION_KEY is missing from .dev.vars, and only that key opens'} what this tool holds sealed: ${sealed.join(', ')}.`, keyWayBack());
 if (!lost.length && missingOwner === 'gone') issues.push('The local database has no active owner, although setup claimed one. Setup does not make another.');
 if (lost.length || missingOwner === 'gone') issues.push(wayBack());
 else if (setupNeeded) return issues;
 else if (!found) issues.push(`This checkout has no local database yet. Run ${rerInvocation()} setup.`);
 else if (missingOwner) issues.push(`This tool has no owner yet, so its setup is not finished. Run ${rerInvocation()} setup.`);
 else if (pending.length) issues.push(`${pending.length === 1 ? 'Migration' : `${pending.length} migrations:`} ${pending.join(', ')} not applied to the local database. ${rerInvocation()} setup or ${rerInvocation()} dev applies ${pending.length === 1 ? 'it' : 'them'}.`);
 warnings.push(...notes);
 if (project.adapter.scheduled !== false) {
  try {
   if (!(await declaredCrons(project.root, project.adapter)).length) issues.push('No scheduled trigger is declared, so scheduled work never runs. Declare triggers.crons in wrangler.jsonc, or scheduled: false in the command adapter when the tool has no scheduled work.');
  } catch (error) { issues.push(`Scheduled work cannot run: ${error.message}`); }
 }
 return issues;
}

export function doctorSummary(result) {
 const lines = [result.ok ? 'Local checks passed.' : 'Local checks need attention.'];
 if (result.node.expected) lines.push(`Node: ${result.node.actual} (expected ${result.node.expected}).`);
 if (result.pnpm) {
  lines.push(`pnpm: ${result.pnpm.actual ?? 'unavailable'} (expected ${result.pnpm.expected ?? 'an exact project pin'}).`);
  if (result.pnpm.issue) lines.push(result.pnpm.issue);
 }
 if (result.missingInputs.length) {
  lines.push('Missing local inputs:');
  for (const name of result.missingInputs) lines.push(`  ${name}${result.sources[name] ? `: ${result.sources[name]}` : ''}`);
  if (result.setupNeeded) lines.push(`Run ${rerInvocation()} setup to configure this checkout.`);
 }
 const unavailable = result.operations.commands.filter(command => !command.available);
 if (unavailable.length) lines.push('Unavailable command inputs:', ...unavailable.map(command => `  ${command.name}: restore its declared input files.`));
 if (result.operations.configuration === 'invalid') lines.push('Local configuration is invalid. Check the declared configuration module; private validator details are suppressed.');
 for (const loop of result.operations.loops ?? []) if (!['ready', 'optional-disabled'].includes(loop.status) && !loop.deploymentOnly) lines.push(`Loop ${loop.id}: ${loop.status}${loop.missingEnvironment?.length ? `; missing ${loop.missingEnvironment.join(', ')}` : ''}.`);
 if (!result.state.safe) lines.push(`Local state: ${result.state.issue}`);
 lines.push(...result.data.issues);
 if (result.browser?.issue) lines.push(`Browser dependencies: ${result.browser.issue}`);
 else if (result.browser?.note) lines.push(result.browser.note);
 for (const issue of result.ai.issues) lines.push(`AI ${issue.feature}: ${issue.code}: ${issue.message}`);
 for (const dependency of result.dependencies) lines.push(`Dependency ${dependency.interface ?? 'local state'}: ${dependency.status}.`);
 for (const warning of result.warnings) lines.push(typeof warning === 'string' ? warning : warning.message);
 if (result.deploymentInputs.length) lines.push(`Optional for local use; needed to deploy: ${result.deploymentInputs.join(', ')}.`);
 lines.push('Remote deployment, provider credentials and permissions, and deployed health were not checked.');
 return lines.join('\n');
}

// SC-05: a seed declaring devIdentity loads the dev layer only from a local-only
// entry that its dev configuration names, never from the deployed main, lets
// rer build scan its output.
async function devIdentityClauses(root, adapter) {
 const declaration = adapter.devIdentity;
 const text = async path => { try { return await readFile(await contained(root, path), 'utf8'); } catch { return null; } };
 const entry = typeof declaration.entry === 'string' ? declaration.entry.replace(/^\.\//, '') : '';
 const main = await deployedMain(root, adapter);
 const production = main ? await text(main) : null;
 const configs = (await Promise.all(['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs', 'wrangler.local.jsonc', 'wrangler.local.json', 'wrangler.local.toml'].map(text))).filter(Boolean);
 return [
  ['SC-05.dev-identity.entry', entry && await text(entry) !== null && entry !== main && configs.some(config => config.includes(entry)), 'Declare devIdentity.entry as an existing local-only Worker entry that the local Vite or wrangler configuration loads and that is not the deployed main.'],
  ['SC-05.dev-identity.exclusion', production !== null && !/operator-auth\/dev\//.test(production) && !production.includes(entry.replace(/\.[a-z]+$/, '')) && Array.isArray(declaration.output) && declaration.output.length > 0, `Keep the deployed main free of the dev layer and its local entry, and declare devIdentity.output so ${rerInvocation()} build refuses output containing the dev layer.`],
 ];
}
