import { interruptedCommand } from './deploy-outcome.mjs';
import { deployAgain } from './deploy-inputs.mjs';
import { rerInvocation, shared } from './shared.mjs';
import { ensureChromium } from './browser-runtime.mjs';
import { dependencyInputs } from './dependency-input.mjs';
import { linkDependencies } from './dependencies.mjs';
import { deployDependencyInputs } from './deploy-signin-inputs.mjs';
import { localDefaultsVariable } from './setup-input.mjs';
import { serverDefaults } from './contract.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tools, doctor } from './inspect.mjs';
import { availablePort, selectedOrigin, setupInput, stateSafety, refuseLegacyProcess } from './local.mjs';
import { missing, refuse, refuseLocalOperation, RerError, approvedFailureFor, lifecycleError, retainTransferFailure } from './errors.mjs';
import { executeDeclared } from './independent.mjs';
import { transfer } from './transfers.mjs';
import { runtimeFrontDoor } from './runtime-front-door.mjs';
import { helperPorts } from './helper-port.mjs';
import { localCliSessionProof, localSettingKeys } from './settings.mjs';
import { rememberSetupAnswers } from './setup-answers.mjs';
import { trackedChanges } from './deploy-source.mjs';
import { commitSetupWrites, discardSetupWrites, setupCommitLine } from './setup-commit.mjs';
import { ensureDevKey, refuseDevLayerOutput } from './dev-identity.mjs';
import { withoutLocalSettings, refuseLocalEnvOutput } from './local-env.mjs';
import { announceDoorRoute } from './door-mode.mjs';
import { currentLogin } from '../modules/deploy-kit/cloudflare-login.mjs';
import { withoutPnpmChatter } from './pnpm-chatter.mjs';
import { setupMigrationFailure } from './setup-migration-failure.mjs';
import { adapterStage, retainSetupFailure, setupAttemptLog } from './setup-attempt.mjs';

export async function runCommand(project, options, out) {
 if (project.profile === 'first-party' && ['build', 'dev', 'preview', 'deploy'].includes(options.verb)) {
  const { readAgentSurface } = await import('./agent-surface.mjs');
  const surface = await readAgentSurface(project.root);
  if (surface?.surface.verification?.history !== undefined) await (await import('./agent-history.mjs')).historyDeclaration(project.root, surface.surface.verification.history);
 }
 if (options.verb === 'deploy' && !options.site && !options.demo) {
  const { validateDeployOptions } = await import('./deploy-command.mjs');
  validateDeployOptions(options);
  const { withDeployEnvironment } = await import('./deploy-inputs.mjs');
  return withDeployEnvironment(project, options, out, async (redaction, callerEnv) => {
   const { readDeployBrand } = await import('./deploy-brand.mjs');
   const builds = !options.remove && !options.setSecret && !options.unsetSecret && !options.rotateSecret && !options.reopenInstallationKey && !options.unpair && !options.business;
   const brand = builds && project.profile === 'first-party' ? await readDeployBrand(project.root, options.envFile) : undefined;
   return runLifecycle(project, options, out, redaction, brand, callerEnv);
  }).catch(async error => {
   const { pendingPreflightFailure } = await import('./deploy-pending.mjs');
   throw await pendingPreflightFailure(project, options, error);
  });
 }
 return runLifecycle(project, options, out);
}

async function runLifecycle(project, options, out, deployRedaction, brand, callerEnv) {
 if (project.profile === 'first-party' && ['build','deploy'].includes(options.verb) && !options.demo && !options.site && process.env.RER_DEMO) throw refuse('Production build and deploy refuse the local-only RER_DEMO environment binding. Unset it before retrying.');
 if(project.profile==='first-party'&&options.verb==='outbox')throw refuse(`Captured mail has been retired: local sign-in needs no mail. Run ${rerInvocation()} dev and open its RER_OPEN link; to sign in as an invited member, run ${rerInvocation()} dev --as THEIR_EMAIL.`);
 // rer dev is the real install unless --demo: a RER_DEMO the checkout's settings files hand Wrangler would lift the owner's fences.
 if (project.profile === 'first-party' && options.verb === 'dev' && !options.demo && !options.stop) await (await import('./seed-defaults.mjs')).refuseDemoSetting(project.root);
 if(project.profile==='first-party'&&['dev','preview'].includes(options.verb))return (await import('./managed-server.mjs')).managedServer(project,options,out);
 const cancellation = new AbortController(), signal = cancellation.signal;
 let termination, interruptedDeploy, operation, store, temporary, proxy, answerInput, migrationFailure, selected, untouched, failed = false, installingFrozen = false;
 // Nested public commands stream into their caller's capture and keep their
 // own log separate, including the browser install/setup/preview journey.
 const capture = ['.seed', 'installer', ...(process.env.RER_LOCAL_OPERATION || process.env.RER_ONBOARDING_PROCESS_OWNER ? [`commands-${process.pid}`] : [])];
 // A first-party setup names the stage it reached when it fails, in its own log.
 const attempt = project.profile === 'first-party' && options.verb === 'setup' ? { stage: 'prepare', logName: setupAttemptLog() } : undefined;
 const stage = name => { if (attempt) attempt.stage = name; };
 const handlers = new Map(['SIGINT', 'SIGTERM'].map(name => [name, () => { if (!termination) { termination = name; cancellation.abort(name); } }]));
 for (const [name, handler] of handlers) process.on(name, handler);
 try {
  let input;
  if (project.profile === 'first-party') {
   if (project.adapter?.setup) {
    const { loadInstallerSeed } = await shared('setup-manifest.mjs');
    try { project.setupSeed = await loadInstallerSeed(project.root, project.adapter); }
    catch (error) { throw new RerError('invalid_setup_manifest', `The declared setup manifest or presentation is invalid. ${String(error.message).replace(/\.?$/, '.')} Correct or restore its sources before retrying.`, 2); }
    project.setupManifest = project.setupSeed.manifest;
   }
  }
  if (project.profile === 'first-party' && options.verb !== 'doctor') {
   if (!project.adapter?.run) throw refuse('The first-party command adapter is unavailable. Restore the shared lifecycle adapter.');
   if (options.forwarded.length) throw refuse(`First-party commands do not accept arbitrary forwarded arguments. Run ${rerInvocation()} VERB --help.`);
   await stateSafety(project);
   const { localOperation } = await shared('local/operation.mjs');
   stage('lock');
   // The run site reads no local state: it builds beside a running rer dev.
   if (!options.site) try {
    operation = await localOperation(project.root, process.env.RER_LOCAL_OPERATION, {
     action: options.verb, signal, progress: (text, details) => out.localOperationWait(text, details),
    });
   } catch (error) { throw refuseLocalOperation(error); }
   if(options.verb==='setup'||options.verb==='import'&&(options.target??'local')==='local'){
    const ownership=await refuseLegacyProcess(project,{verb:options.verb,operation});
    if(ownership?.lockProof)out.progress('Local process inspection did not answer; continuing with the exclusive checkout launch lock.\n');
   }
   if (options.verb === 'setup') {
    stage('port');
    selected = await selectedOrigin(project, options, { setup: true });
    stage('answers');
    input = await setupInput(project, options, selected.vars, signal, { origin: selected.url, movedFrom: selected.moved?.from, out });await dependencyInputs({project,input,origin:selected.url});
    stage('port');
    if (!selected.door) await availablePort(selected.host, selected.port, { root: project.root, saved: !selected.explicitPort && selected.savedOrigin !== undefined, verb:options.verb });
    announcePort(out, options, selected);
   }
   stage('prepare');
   const { recoverInterrupted } = await shared('local/recovery.mjs');
   if (operation) await recoverInterrupted(project.root, operation);
  }
  const { createCommands } = await shared('commands.mjs');
  const { privateDirectory } = await shared('private-files.mjs');
  const directory = project.profile === 'first-party' && options.verb !== 'doctor' ? await privateDirectory(project.root, capture) : (temporary = await mkdtemp(join(tmpdir(), 'rer-command-')));
  const state = { logs: [] };
  const progress = text => { if (!installingFrozen || options.json) out.progress(text); };
  store = await createCommands(directory, state, { filterViteWarnings: options.verb === 'setup', filterArchiveReceipts: options.verb === 'export', terminal: options.verb === 'deploy' && options.dryRun ? withoutPnpmChatter(progress) : progress, onWaiting: options.json ? details => out.event('waiting', details) : undefined,
   retryLocalMigrations: options.verb === 'setup', ...(attempt ? { logName: attempt.logName } : {}), onMigrationRetry: options.json ? message => out.event('migration-retry', { message }) : undefined,
   onLocalMigrationFailure: options.verb === 'setup' && project.profile === 'first-party' ? (diagnostic, file) => { migrationFailure = diagnostic && { diagnostic, file }; } : undefined,
   queue: ['install','setup','build','verify','deploy','export','import'].includes(options.verb)?{verb:options.verb,originalCI:process.env.CI==='true'}:undefined });
  store.state = state;
  if (deployRedaction) store.addSecrets?.(Object.values(process.env).filter(value => value && deployRedaction.redact(value) !== value));
  currentLogin()?.follow(value => store.addSecrets?.([value]));
  store.setupManifest = project.setupManifest;
  store.step = async label => { state.step = store.redact(label); store.report(label); };
  store.phase = async phase => { state.phase = phase; };
  store.setCommandSignal(signal);
  if (options.verb === 'doctor') return await doctor(project, store, signal);
  if (project.profile === 'independent') return await executeDeclared(project, options, store, signal);
  const adapter = project.adapter;
  let deployTarget;
  if (options.verb === 'deploy' && !options.site && !options.demo && typeof adapter.deploy === 'function') {
   const { declarationFor, deploymentWorker } = await import('./deploy-declaration.mjs');
   deployTarget = await declarationFor(project.root, adapter, options);
   if (options.dryRun) {
    const worker = deploymentWorker(deployTarget.value, options);
    store.report(`Worker: ${worker} (${deployTarget.value.project}, environment ${options.environment ?? 'production'})`);
   }
  }
  if (options.answers && options.verb === 'deploy') {
   const { readDeployAnswers, answerValues } = await import('./deploy-answers.mjs');
   answerInput = await readDeployAnswers(project, options, callerEnv);
   store.addSecrets(answerValues(answerInput));
   if (answerInput.localMail) store.report('MAIL_PROVIDER in the answers file keeps mail on this computer, so it stays with rer setup. The hosted app takes its mail settings from --env-file or the tool\'s own default.');
   if (options.dryRun) {
    if (options.json) out.event('deploy-answers', { names: answerInput.accepted });
    else out.progress(`Accepted answer fields: ${answerInput.accepted.join(', ') || 'none'}\n`);
   }
  }
  if (deployTarget && !options.remove && !options.setSecret && !options.unsetSecret && !options.rotateSecret && !options.reopenInstallationKey && !options.pair && !options.unpair && !options.business)
   await (await import('./seed-defaults.mjs')).refuseSeedDefaults(project, options, out, { brand, answerInput, signal, redact: deployRedaction?.redact });
  stage('tools');
  await tools(project.root, store, signal);
  // The run site: static pages built from edition identity, never the app build.
  if (options.site) return await (await import('./site.mjs')).siteCommand(project, options, store, signal, out);
  // The hosted demo: a native Worker Loader host on demo.<domain>.
  if (options.verb === 'deploy' && options.demo) return await (await import('./demo-host.mjs')).demoHostCommand(project, options, store, signal, out, operation);
  if (options.verb === 'install') {
   try {
    const { dependencyEnvironment } = await shared('dependency-environment.mjs');
    if (!options.json) out.progress('Installing frozen dependencies\n');
    installingFrozen = true;
    await store.run('Installing frozen dependencies', 'pnpm', ['install', '--frozen-lockfile'], { cwd: project.root, signal, env: { ...dependencyEnvironment(), CI: 'true' }, display: 'pnpm install --frozen-lockfile' });
    installingFrozen = false;
    // The test browser downloads on first need (verify), not here. Package
    // scripts run with the pinned pnpm through rer run, which keeps pnpm off PATH.
    if (!options.json) store.report(`Run this project's package scripts with ${rerInvocation()} run SCRIPT (it uses the pnpm this project pins), and any other pnpm command, such as a pin update, with ${rerInvocation()} pnpm ARGS (it also uses the pnpm store these dependencies link from).`);
    return {};
   } catch (error) { if (signal.aborted) throw error; throw await installStepError(error, store, project.root); } finally { installingFrozen = false; }
  }
  if (options.verb === 'verify') {
   const target = adapter.verify;
   if (!Array.isArray(target)) throw refuse('A complete internal verification target is missing.');
   await (await import('./verify-development.mjs')).verifyDevelopment(project, store, signal, operation.token);
   await ensureChromium(project.root, store, signal, project.adapter?.browser);
   await store.run('Verifying application', target[0], target[1], { cwd: project.root, signal, env: { ...process.env, RER_LOCAL_OPERATION: operation.token } });
   await store.step(`Serving the production build as ${rerInvocation()} deploy hosts it`);
   const declaration = adapter.deployDeclaration ?? adapter.deploy?.declaration;
   const hosted = await (await import('./hosted-output.mjs')).checkHostedOutput(project.root, { declaration });
   await store.step('Checking that page sections hydrate as separate units');
   const hydration = await (await import('./hydration/check.mjs')).checkHydration(project.root, { pages: adapter.publicPages, declaration, report: lines => lines.forEach(line => store.report(line)), json: options.json });
   const agentDoor = await (await import('./agent-door.mjs')).checkAgentDoor(project.root, { declaration, setupManifest: project.setupManifest, owner: adapter.hooks?.owner, report: line => store.report(line) });
   await store.step('Checking statement size and growth with data');
   const size = await (await import('./size/verify-step.mjs')).checkSizeStep(project.root, { report: line => store.report(line) });
   return { hosted, hydration, agentDoor, size };
  }
  if (['export', 'import'].includes(options.verb)) return await transfer(project, options, signal, { store, operationToken: operation.token });
  if (options.verb === 'deploy') {
   if (typeof adapter.deploy !== 'function') throw refuse('Owner-account deploy declaration is missing.');
   const link = async (origin, appSetupToken, signin, declaration, env) => linkDependencies({project, input:await deployDependencyInputs(project, answerInput, declaration, env), origin,store,signal,appSetupToken,signin});
   return await (await import('./deploy-command.mjs')).deployCommand({ adapter, root: project.root, options, store, signal, operationToken: operation.token, localOnlyKeys: adapter.localOnlyKeys ?? [], checkBuild: () => refuseDevLayerOutput(project.root, adapter.devIdentity), setupManifest: project.setupManifest, setupSeed: project.setupSeed, linkDependencies: link, declarationPath: deployTarget?.path, hookPreflight: deployTarget?.hookPreflight, brand, answerInput });
  }
  const devKey = adapter.devIdentity && options.verb === 'setup' ? await ensureDevKey(project.root) : null;
  if (devKey) store.addSecrets?.([devKey]);
  let app;
  if (options.verb === 'setup') { proxy = await runtimeFrontDoor({ ...selected, devKey: devKey ?? undefined, origin: selected.url }); if (selected.door) await announceDoorRoute(selected, proxy); }
  const { appFetch } = await shared('app-fetch.mjs');
  const emailKey = localSettingKeys(project).email;
  const privateSettings = [...adapter.settings, '.rer/local/models.json', ...(project.privateInputs??[])];
  // The tracked files already changed before setup, so setup commits only its own writes.
  untouched = options.verb === 'setup' ? trackedChanges(project.root) : undefined;
  // The company's details go into the tracked files the app reads before it builds.
  stage('company');
  if (options.verb === 'setup' && project.company) project.company.summary = await (await import('./company-setup.mjs')).applyCompany(project, input, store);
  const run = () => adapter.run(project.root, input ?? { [emailKey]: options.ownerEmail ?? selected?.vars[emailKey] }, store,
   child => { app = child; }, signal,
   { verb: options.verb, ownerKey: emailKey, selectedOrigin: selected?.url, runtimePort: proxy?.runtimePort, setRuntimePort: port=>proxy.setRuntimePort(port), helperPort: options.verb === 'setup' ? helperPorts(selected) : undefined, operationToken: operation?.token, dev: adapter.dev, privateSettings, devKey: devKey ?? undefined,
    beforeStart: project.ownerReplacement ? async context => {
     await replaceOwner(project, options, out);
     context.vars[emailKey] = project.ownerReplacement.to;
    } : undefined,
    onStartupPhase: options.verb === 'setup' && options.json ? (phase,message) => out.event('startup',{phase,message}) : undefined });
  stage('app');
  let appContext;
  // A production build never sees the checkout's local settings, whatever the seed's build runs.
  if (options.verb === 'build') await withoutLocalSettings(project.root, { settings: privateSettings, operationToken: operation?.token }, run);
  else appContext = await run();
  if (['setup', 'build'].includes(options.verb)) await refuseDevLayerOutput(project.root, adapter.devIdentity);
  if (options.verb === 'build') await refuseLocalEnvOutput(project.root, adapter.devIdentity?.output);
  const url = selected?.url;
  if (options.verb === 'setup') {
   // Only a connected provider leaves first setup open; a native claim with
   // every optional dependency unanswered has already closed it.
   stage('connect');
   const {connected}=await linkDependencies({project,input,origin:url,store,signal});
   if(connected.length) {
    const proof=await localCliSessionProof(project);
    store.addSecrets?.([proof]);
    const completed=await appFetch(url+'/auth/setup-complete',{method:'POST',headers:{Origin:url,'Content-Type':'application/json','x-rer-local-cli':proof},body:'{}',signal});
    if(!completed.ok)throw missing('The dependency setup has not completed an owner claim.');
    await completed.body?.cancel();
   }
   stage('finish');
   await store.stop(app);
   await rememberSetupAnswers(project, input);
   const committed = commitSetupWrites(project.root, untouched);
   const deployNeeds = await hostedNeeds(project);
   // What the copy this set up will and will not do, before anybody relies on it.
   const notes = await setupNotes(project);
   const company = project.company?.summary;
   const setupDestination = appContext?.setupDestination;
   const setupPath = typeof setupDestination === 'string' && /^\/(?![\/\\])/.test(setupDestination) ? setupDestination : '/setup';
   if (options.json) out.event('setup-ready', { url, setupUrl: url+setupPath, ...(committed ? { committed } : {}), ...(deployNeeds.length ? { neededForDeploy: deployNeeds } : {}), notes, ...(company ? { company: { applied: company.lines.applied, assumed: company.assumed, notTaken: company.notTaken, ...(company.opens ? { opens: company.opens } : {}) } } : {}) });
   else {
    const { checkoutPath } = await shared('step-failure.mjs');
    // One write, so the command-not-found guidance closes it once.
    out.human([`Setup complete: ${state.migrationsApplied ? `${state.migrationsApplied} migration${state.migrationsApplied === 1 ? '' : 's'} applied` : 'database already up to date'}, owner set up. Full output: ${store.redact(checkoutPath(project.root, store.logPath))}`,
     `RER_SETUP_READY ${url}`,
     ...(company ? company.lines.text : []),
     ...(committed ? [setupCommitLine(committed, rerInvocation())] : []),
     // What this run proved, so nobody starts it a second time to prove it again before a deploy.
     `This proved it on this computer: it built, its database is migrated, it started and answered its health check, and its first owner was claimed. If you have not changed its code, nothing more needs to run here before ${rerInvocation()} deploy, which builds it again, applies its migrations there and checks its health live.`,
     `To open it here: ${rerInvocation()} dev opens ${url} signed in as the owner. ${setupPath === '/setup' ? `For editions with their own first-run form, use the company's answers at ${url}/setup before handing over. ` : ''}${rerInvocation()} preview prints a one-time native owner link on loopback; ${rerInvocation()} demo also prints a separate native owner entry.`,
     ...notes,
     ...(deployNeeds.length ? [`To host it on your own Cloudflare account later, ${rerInvocation()} deploy needs:`, ...deployNeeds.map(item => `  - ${item}`), `Set them in your environment or a private (mode 0600) file passed with --env-file, then run ${rerInvocation()} deploy: it names anything still missing before it changes anything, so no dry run is needed first.`] : [])].join('\n'));
   }
  } else if (options.verb !== 'build') throw refuse('The requested first-party capability is unavailable.');
  return {};
 } catch (error) {
  failed = true;
  // A setup that stops leaves nothing for deploy to refuse, and its retry commits what it writes again.
  discardSetupWrites(project.root, untouched);
  const failure=migrationFailure ? setupMigrationFailure(project.root, options, store.redact, migrationFailure) : await lifecycleError(error,store,project.root);
  if (answerInput) failure.message = store.redact(failure.message);
  if (termination && options.verb === 'deploy' && (await approvedFailureFor(error, project.root))?.interruptedDeploy) interruptedDeploy = failure.message;
  if (attempt) {
   const failedStage = attempt.stage === 'app' ? ((await approvedFailureFor(error, project.root))?.setupStage ?? await adapterStage(store?.state?.step)) : attempt.stage;
   throw await retainSetupFailure(failure, { stage: failedStage, store, root: project.root, capture, logName: attempt.logName, argv: options.argv ?? process.argv.slice(2) });
  }
  throw ['export','import'].includes(options.verb) ? retainTransferFailure(failure,store,project.root) : failure;
 } finally {
  // Every closer runs: one that fails must not leave the job-queue policy socket
  // listening (the process would never exit) or the local operation held, and
  // must not turn a finished command into a failure or hide the real one.
  const unclosed = [];
  for (const close of [() => store?.closeCommands(), () => proxy?.close(), () => selected?.release?.(), () => operation?.release()]) {
   try { await close(); } catch (error) { unclosed.push(store?.redact?.(String(error?.message)) ?? 'unknown cause'); }
  }
  if (unclosed.length && !failed && !termination) out.progress(`Local cleanup could not confirm that every helper process stopped (${unclosed.join('; ')}). The ${options.verb} itself finished.\n`);
  // A failed independent command's diagnostic points here for its full output.
  if (temporary && !failed) await rm(temporary, { recursive: true, force: true });
  for (const [name, handler] of handlers) process.removeListener(name, handler);
  if (termination) {
   const stopped = unclosed.length ? `Stopped by ${termination}. Local cleanup could not confirm that all owned children stopped.` : `Stopped by ${termination} after owned children were stopped.`;
   throw new RerError('cancelled', interruptedDeploy ? stopped + '\n' + interruptedDeploy : interruptedCommand(options, stopped, deployAgain(options), project.adapter), termination === 'SIGINT' ? 130 : 143);
  }
 }
}

// An explicit rer setup lists what hosting this checkout will need; the setup
// a zero-setup rer dev runs does not. The list is advice: it never fails setup.
async function hostedNeeds(project) {
 if (process.env[localDefaultsVariable] === '1') return [];
 try { return await (await import('./deploy-command.mjs')).hostedDeployNeeds(project); } catch { return []; }
}

async function setupNotes(project) {
 const { lifetimeNote, mailNote, quietLimit } = await import('./local-run.mjs');
 // Unreadable schedules are refused by name when dev starts, never by a finished setup.
 const crons = project.adapter?.scheduled === false ? [] : await (await import('./scheduled.mjs')).declaredCrons(project.root, project.adapter).catch(() => []);
 const chosen = Number(process.env.RER_SERVER_IDLE_SECONDS), idleChosen = Number.isSafeInteger(chosen) && chosen > 0;
 return [lifetimeNote({ quietSeconds: quietLimit({ options: { idleChosen, idleTimeout: idleChosen ? chosen : serverDefaults.idleSeconds }, crons }), scheduled: crons.length > 0 }), await mailNote(project)];
}

// A failed install step names itself: its command, exit code, last output and
// full log. A step that stopped outside a command still names the step and log.
async function installStepError(error, store, root) {
 const { approvedFailure } = await shared('failures.mjs');
 // A step the job queue never admitted is a busy machine; its message already says what to do.
 if (approvedFailure(error)?.code === 'machine_busy') return error;
 const { checkoutPath, stepDiagnostic, stepFailureText } = await shared('step-failure.mjs');
 const step = approvedFailure(error)?.step ?? stepDiagnostic({ name: store.state.step, output: store.state.logs, log: store.redact(checkoutPath(root, store.logPath)) });
 // pnpm's stable machine codes select public wording; its raw diagnostic is
 // retained in the structured step and private capture, never in this sentence.
 const text = step.output.join('\n');
 const refusal = [
  ['ERR_PNPM_OUTDATED_LOCKFILE', 'pnpm-lock.yaml does not match package.json'],
  ['ERR_PNPM_NO_LOCKFILE', 'pnpm-lock.yaml is missing'],
  ['ERR_PNPM_LOCKFILE_BREAKING_CHANGE', 'pnpm-lock.yaml was written by an incompatible pnpm version'],
 ].find(([code]) => text.includes(code)) ?? (text.includes('Headless installation requires a pnpm-lock.yaml file') ? ['ERR_PNPM_NO_LOCKFILE', 'pnpm-lock.yaml is missing'] : undefined);
 if (refusal) {
  const { toolCommand } = await shared('tool-command.mjs');
  const { shellQuote } = await import('./node-runtime-cache.mjs');
  const [program, args] = toolCommand('pnpm', ['install', '--no-frozen-lockfile']);
  const next = [program, ...args].map(value => /^[A-Za-z0-9_.-]+$/.test(value) ? value : shellQuote(value)).join(' ');
  return new RerError(refusal[0], `${refusal[1]}, so the install was stopped; run ${next} to update it, then retry.\n${stepFailureText(step)}`, 1, { step, childExitCode: step.exitCode, signal: step.signal });
 }
 // Only a RerError's message or a symbolic error code is safe to show; a native message can hold private data.
 const cause = error instanceof RerError ? `\n${error.message}` : /^[A-Z][A-Z0-9_]{1,63}$/.test(error?.code ?? '') ? `\nCause: ${error.code}` : '';
 return new RerError(error instanceof RerError ? error.code : 'install_step_failed', `${stepFailureText(step)}${cause}`, error instanceof RerError ? error.exitCode : 1, { step, ...(Number.isInteger(step.exitCode) ? { childExitCode: step.exitCode, signal: step.signal } : {}) });
}

// Replace the trial owner only after the adapter has accepted its inputs and
// prepared its build and migrations, while setup still owns the checkout lock.
async function replaceOwner(project, options, out) {
 const { from, to, displayName } = project.ownerReplacement, { replaceLocalOwner } = await shared('local/owner.mjs');
 await replaceLocalOwner(project.root, from, to, message => refuse(message), displayName);
 const secrets = project.adapter.hooks?.secrets, key = localSettingKeys(project).email;
 if (secrets) {
  const { readSettings, replaceSavedSetting } = await shared('adapter-settings.mjs');
  if ((await readSettings(project.root, secrets)).values[key]?.toLowerCase() === from.toLowerCase()) await replaceSavedSetting(project.root, secrets, key, to);
 }
 if (options.json) out.event('owner-replaced', { from, to });
 else out.human(`Replacing the zero-setup local owner ${from} with ${to}. Local data is kept.`);
}

// One plain line saying which port this checkout uses, and what moved.
function announcePort(out, options, selected) {
 if (selected.door) { if (options.json) out.event('origin', { url: selected.url, door: true }); else out.human(`Using ${selected.url} for this checkout, served through the front door.`); return; }
 const { moved, skipped } = selected;
 const line = moved ? (moved.busy ? `Port ${moved.fromPort} is in use, so this checkout moves to a free one: port ${selected.port}, at ${moved.to}. Its data is kept.` : moved.hostMoved ? `Moving this checkout from ${moved.from} to ${moved.to}. Its data is kept.` : `Moving this checkout from port ${moved.fromPort} to port ${selected.port}. Its data is kept.`)
  : !selected.savedOrigin ? `Using port ${selected.port} for this checkout${skipped ? ` (${skipped} is in use)` : ''}.` : undefined;
 if (!line) return;
 if (options.json) out.event('port', { port: selected.port, ...(moved ? { movedFrom: moved.fromPort, origin: moved.to, movedFromOrigin: moved.from } : {}) });
 else out.human(line);
}
