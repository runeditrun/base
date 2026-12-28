import { requireProductionAuth, mailOffNotice } from './production-auth.mjs';
import { mailOffSignInCommand } from './production-mail.mjs';
import { relayDeclarations } from './deploy-mail-sender.mjs';
import { enforceDeployPolicy } from './deploy-policy.mjs';
import { observedReadiness } from '../modules/deploy-kit/readiness-window.mjs';
import { declarationFor } from './deploy-declaration.mjs';
export { declarationFor, deploymentWorker } from './deploy-declaration.mjs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { brandingFile } from './deploy-brand.mjs';
import { deployHookError, invalid, refuse, RerError } from './errors.mjs';
import { pinnedOwnerController, pinnedSenderAcquisition } from './deploy-controller.mjs';
import { ownerDeploy, unverifiedHookFailure } from './deploy.mjs';
import { secretFailureMessage, workersScopeMessage } from './deploy-secret-error.mjs';
import { deployEnvironment, deployAgain, putBackAgain } from './deploy-inputs.mjs';
import { usesOwnerKit } from './deploy-outcome.mjs';
import { claimHostedOwner } from './deploy-owner.mjs';
import { deployOwnerInput } from './deploy-owner-input.mjs';
import { checkHostedSetup, hostedSetupFailure } from './deploy-setup.mjs';
import { checkHostedEntry, deployEntryPaths } from './deploy-entry.mjs';
import { observeOwner, ownerExchangeFailure } from './deploy-observation.mjs';
import { committedSource, uncommittedNotice } from './deploy-source.mjs';
import { hookOrigin, hookVerificationFailure, waitForSource } from './deploy-hook.mjs';
import { rememberHookState, validatedHookState, hookState, ownRecordExists } from './deploy-hook-record.mjs';
import { collisionNote } from './deploy-collision.mjs';
import { followHookMail } from './deploy-hook-mail.mjs';
import { unsentOptionalSecrets, unsentSecretsLine } from './deploy-hook-secrets.mjs';
import { main as owner, withDeployProgress, withLocalDeployPlan, withOwnerDeploySignal } from '../modules/deploy-kit/owner-cli.mjs';
import { ownerStateTarget, withScopeHints } from '../modules/deploy-kit/owner.mjs';
import { cloudflare } from '../modules/deploy-kit/provider.mjs';
import { refuseLocalModels } from '../modules/deploy-kit/local-only.mjs';
import { deployDiagnostic, migrationFailure, providerFailure, assetFailure, ownerTargetFailure, unfinishedPutBack } from '../modules/deploy-kit/diagnostics.mjs';
import { shared } from './shared.mjs';
import { settingKinds } from './deploy-settings.mjs';
import { cloudflareCredentials, neededForRealDeploy, reportNeeded } from './deploy-needs.mjs';
import { keepHookSecrets, savedSecrets } from './deploy-secrets.mjs';
import { keepHookPairing } from './deploy-pairing.mjs';
import { pairingProof } from '../modules/deploy-kit/pairing-proof.mjs';
import { hasCallerCloudflareCredential } from '../modules/deploy-kit/env-file.mjs';
import { withoutLocalSettings, refuseLocalEnvOutput } from './local-env.mjs';
import { loginCredentials } from '../modules/deploy-kit/cloudflare-login.mjs';
import { deployProductDirectory, deployProductArguments, DeployProductError } from './deploy-product.mjs';
import { recordedDomainMail } from '../modules/deploy-kit/recorded-domain-mail.mjs';
import { withMailInputs } from '../modules/deploy-kit/mail-inputs.mjs';

// A hook may wrap this controller. Its needs return to the caller, which renders
// the combined dry-run summary once after every local plan step has succeeded.
const deferDryRunSummary = Symbol('defer dry-run summary');

export function validateDeployOptions(options) {
 const changes = [options.remove && '--remove', options.setSecret && '--set-secret', options.unsetSecret && '--unset-secret', options.rotateSecret && '--rotate-secret', options.reopenInstallationKey && '--reopen-installation-key', options.pair && '--pair', options.unpair && '--unpair', options.business && '--business'].filter(Boolean);
 if (changes.length > 1 || changes.length && options.dryRun && !options.remove) throw invalid(`Use ${changes.join(', ')}${options.dryRun ? ' and --dry-run' : ''} on separate runs.`);
}

// Look up only the active deployment of the Worker this checkout targets.
// The deployment itself still checks ownership before it can change anything.
export async function hasProductionDeployment({ root, adapter }, { signal, redact }) {
 const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = { ...process.env, ...loginCredentials(process.env) };
 if (!accountId?.trim() || !token?.trim()) return false;
 const { value: declaration } = await declarationFor(root, adapter);
 const environment = 'production';
 const statePath = join(root, await hookState(root, environment) ?? join('.rer', 'deploy', `${environment}.json`));
 try {
  const api = withScopeHints(cloudflare({ accountId, token, requestSignal: () => signal }));
  const { worker } = await ownerStateTarget(api, { project: declaration.project, environment, statePath });
  const { result } = await api.envelope(`/workers/scripts/${worker}/deployments?page=1&per_page=1`);
  if (!Array.isArray(result?.deployments)) throw Error('invalid-deployments');
  return result.deployments.length > 0;
 } catch (error) {
  signal?.throwIfAborted();
  if (error.status === 404) return false;
  const target = ownerTargetFailure(error);
  if (target) throw refuse(target);
  const detail = providerFailure(error, redact);
  throw refuse(`Could not check for an existing production deployment. ${detail ? detail + '. ' : ''}Check the Cloudflare credentials and Worker access, then deploy again. Nothing was built or uploaded.`);
 }
}

// What a real deploy of this checkout still needs from its owner, read from its
// deploy declaration as a dry run reads it. Local setup lists it when it ends.
export async function hostedDeployNeeds(project) {
 const { adapter, root, setupManifest, setupSeed } = project;
 if (typeof adapter?.deploy !== 'function') return [];
 const { path, value } = await declarationFor(root, adapter);
 const options = { dryRun: true }, settings = adapter.hooks?.secrets ?? adapter.settings;
 const { env } = await deployEnvironment({ root, options, declaration: value, setupManifest, adapter, settings, localOnlyKeys: adapter.localOnlyKeys ?? [] });
 // An owner deploy binds Base's mail inputs the owner gives, listed in the declaration or not (mail-inputs.mjs).
 const declaration = adapter.deploy.managesHostedOwner ? withMailInputs(value, env) : value;
 // A seed that signs its owner in without mail accepts MAIL_PROVIDER=none. A seed that declares the relay's four
 // settings gets that from the deploy itself, so mail is no need there; any other seed's deploy refuses without it.
 const auth = values => requireProductionAuth({ root, declaration, env: values, setupManifest, setupSeed, adapter, declarationPath: path, options });
 const providerName = (declaration.secrets ?? []).find?.(item => item?.binding === 'MAIL_PROVIDER')?.environment ?? 'MAIL_PROVIDER';
 const signInCommand = mailOffSignInCommand(adapter), none = signInCommand && !env.MAIL_PROVIDER?.trim() && !env[providerName]?.trim();
 // A routed pin older than the Business sender request does not make mail off itself: its first deploy asks for a sender
 // or is refused, so setup lists MAIL_PROVIDER=none beside the mail inputs.
 const selfOff = none && relayDeclarations(declaration).every(Boolean) && (pinnedSenderAcquisition(root) === true || !await pinnedOwnerController(root, adapter.deploy));
 let { signIn } = (selfOff ? await auth({ ...env, MAIL_PROVIDER: 'none', [providerName]: 'none' }).catch(() => undefined) : undefined) ?? await auth(env) ?? {};
 if (none && !selfOff && signIn) signIn = `${providerName}=none to deploy with mail off (sign in with ${signInCommand}), or ${signIn}`;
 return neededForRealDeploy({ declaration, env, signIn, setupManifest });
}

export function deployCommand(context) {
 return withOwnerDeploySignal(context.signal, () => deployScoped(context));
}

/** What does the work of --answers in an app whose own deploy hook does not take it. */
async function answersRefusal(root) {
 const branding = await access(join(root, brandingFile)).then(() => true, () => false);
 return `This deploy hook does not accept --answers. ${branding ? `Set the company name and the app's other public settings in ${brandingFile} and commit it; put` : 'Put'} the owner's email, hosting settings and secrets in an owned 0600 file and pass it with --env-file FILE. Nothing was built or uploaded.`;
}

async function deployScoped(context) {
 const { adapter, root, options, store, setupManifest, linkDependencies, localOnlyKeys = [], answerInput } = context;
 validateDeployOptions(options);
 try { await refuseLocalModels(root); } catch { throw refuse('Deploy refuses the local-only key file .rer/local/models.json. Remove live-dev credentials before deployment.'); }
 // Check the selected file itself after lifecycle preflight and tool checks.
 const { path, value: declaration, hookPreflight } = await declarationFor(root, adapter, options, context);
 context = { ...context, declarationPath: path };
 const routed = await pinnedOwnerController(root, adapter.deploy);
 if (context.brand && !routed && !adapter.deploy.acceptsDeployBrand)
  throw refuse('This deploy hook does not accept a deploy brand. Use the standard rer ownerDeploy controller. Nothing was built or uploaded.');
 if (answerInput && !routed && !adapter.deploy.acceptsDeployAnswers)
  throw refuse(await answersRefusal(root));
 const existingOnly = options.versionOnly ? '--version-only' : options.putBack ? '--put-back' : undefined;
 const kitPutBack = options.putBack && (routed || adapter.deploy.usesOwnerDeployKit === true);
 if (options.putBack && !kitPutBack && !adapter.deploy.acceptsPutBackVersion)
  throw refuse('This deploy hook does not accept --put-back VERSION_ID. Use a hook that supports restoring the specified Worker version.');
 if (existingOnly && !kitPutBack && (routed || !adapter.deploy.acceptsVersionOnly))
  throw refuse(`This deploy hook does not offer ${existingOnly}, so it cannot keep an existing installation's routes and custom domains. Nothing was built or uploaded.`);
 // Check the selected environment's custody before policy, builds or hooks run.
 if (hasCallerCloudflareCredential()) await savedSecrets(root, options.environment ?? 'production');
 const settings = adapter.hooks?.secrets ?? adapter.settings;
 await enforceDeployPolicy({ ...context, declaration, declarationPath: path, settings });
 // Required secrets have been checked; retain the production sign-in guidance.
 const dryRun = async (result, ownerInput, { planned = true } = {}) => {
  const production = await deployEnvironment({ root, options, declaration, setupManifest, adapter, settings, localOnlyKeys, answerInput });
  const environment = options.environment ?? 'production';
  const state = await hookState(root, environment);
  const plan = result?.plan ?? (!planned ? undefined : (await owner(['local-plan', '--declaration', path, '--environment', environment, ...(state ? ['--state', state] : []), ...await deployProductArguments(root, deployProductDirectory(declaration))], production.env, { cwd: root, localOnlyKeys })).plan);
  result = { ...result, dryRun: true, deployed: false, providerChecked: false, plan };
  // rer's own deploy binds Base's mail inputs the owner gives (mail-inputs.mjs): judge the mail it will bind, a relay's included.
  let bound = declaration;
  if (adapter.deploy.managesHostedOwner) {
   const recorded = await recordedDomainMail(root, environment, state, declaration, production.env, {offline:true});
   Object.assign(production.env, recorded.retainedOff);
   bound = withMailInputs(recorded.declaration, production.env);
  }
  const { signIn, mailOff } = await requireProductionAuth({ root, declaration: bound, env: production.env, setupManifest, setupSeed: context.setupSeed, adapter, declarationPath: path, options, answerInput }) ?? {};
  const { neededForRealDeploy: ownerNeeded = [], ownerNameSource } = ownerInput;
  const needed = [...new Set([...neededForRealDeploy({ declaration: bound, env: production.env, signIn, secretsChecked: false, setupManifest }), ...(result.neededForRealDeploy ?? []), ...ownerNeeded])];
  // This build was of the working tree; a real deploy publishes the last commit only.
  const uncommitted = uncommittedNotice(root);
  if (!context[deferDryRunSummary]) {
   if (mailOff) store.report(mailOffNotice(mailOff, options.environment ?? 'production'), { names: mailOff.credentialNames });
   if (plan?.deployVersion) {
    const { name, type, text } = plan.deployVersion;
    store.report(`  ${name} = ${text} (${type})`);
   }
   // The one completion line: rer's own plan step (or its deliberate skip) succeeded. A hook's own line says only that the hook finished.
   store.report('deploy: local dry run complete; no credentials were needed, no Cloudflare requests were made and nothing was changed remotely. Target secrets and remote readiness were not checked.');
   if (uncommitted) store.report(uncommitted.line);
   reportNeeded(store, needed);
   if (ownerNameSource === 'email') store.report('Rer derives the owner name from the owner email. Supply --owner-name to choose a different name.');
   if (declaration.secrets?.some(item => item.binding === 'INSTALLATION_KEY')) store.report('deploy: INSTALLATION_KEY is a private generated binding; INSTALLATION_KEY_PREVIOUS is optional and managed only during rotation or an explicit retired-key reopen. Values are withheld.');
  }
  return { ...result, ...(needed.length ? { neededForRealDeploy: needed } : {}), ...(uncommitted?.paths.length ? { uncommitted: uncommitted.paths } : {}), ...(ownerNameSource ? { ownerNameSource } : {}) };
 };
 if (existingOnly && !options.dryRun) return (await import('./deploy-version.mjs')).versionOnlyDeploy({ ...context, declaration, settings, kitPutBack });
 if (adapter.deploy.usesOwnerDeployKit === true) context = { ...context, ownerDeployKit: owner };
 const deploy = routed
  ? ownerDeploy(path, adapter, { acquireBusinessSender: pinnedSenderAcquisition(root) })
  : adapter.deploy.bind(adapter);
 const runHook = hookContext => options.dryRun ? withLocalDeployPlan(async () => {
  try { return await deploy({ ...hookContext, [deferDryRunSummary]: true }); }
  catch (error) {
   // Production-only owner/input preflights may refuse before the hook builds.
   // An offline plan defers those inputs, retaining the refusal as guidance.
   if (hookPreflight || !(error instanceof RerError) || error.code !== 'missing_input') throw await deployHookError(error, root, store.redact);
   const result = await ownerDeploy(path, adapter)(hookContext);
   return { ...result, neededForRealDeploy: [error.message, ...(result.neededForRealDeploy ?? [])] };
  }
 }) : withDeployProgress(line => store.report(line), async () => {
  await followHookMail({ root, options, readEnv: () => process.env, report: line => store.report(line) });
  try { return await deploy(hookContext); }
  catch (error) { throw await deployHookError(error, root, store.redact); }
 }, 'Running the application deployment');
 // Custom hooks historically ignored these flags. Only the ownership controller
 // may perform them; neither a build nor a custom upload runs here.
 if (options.remove || options.setSecret || options.unsetSecret || options.reopenInstallationKey || options.pair || options.unpair || options.business) return ownerDeploy(path, adapter)(context);
 if (options.rotateSecret && (adapter.deploy.usesOwnerDeployKit || options.rotateSecret.split(',').includes('INSTALLATION_KEY'))) return ownerDeploy(path, adapter)(context);
 // A hook that deployed through the kit keeps what its Worker holds: rotate there as a secret change.
 if (options.rotateSecret && !adapter.deploy.managesHostedOwner && await hookState(root, options.environment ?? 'production')) return ownerDeploy(path, adapter)(context);
 if (adapter.deploy.managesHostedOwner) {
  if (!options.dryRun) {
   try { return await runHook(context); }
   catch (error) {
    const message = unverifiedHookFailure(error, store.redact, deployAgain(options));
    if (!message) throw error;
    const { commandFailure } = await shared('failures.mjs');
    throw commandFailure(message, {interruptedDeploy:context.signal?.aborted});
   }
  }
  const { env } = await deployEnvironment({ root, options, declaration, setupManifest, adapter, settings, localOnlyKeys, answerInput });
  const ownerInput = await deployOwnerInput({ ...context, declaration, env });
  const result = await runHook({ ...context, input: ownerInput.input });
  return dryRun(result, ownerInput);
 }
 const productDirectory = deployProductDirectory(declaration);
 const production = await deployEnvironment({ root, options, declaration, setupManifest, adapter, settings, localOnlyKeys, answerInput });
 const { mailOff } = await requireProductionAuth({ root, declaration, env: production.env, setupManifest, setupSeed: context.setupSeed, adapter, declarationPath: path, options, answerInput }) ?? {};
 const sourceSha = options.dryRun ? undefined : committedSource(root, options);
 const ownerInput = await deployOwnerInput({ ...context, declaration, env: production.env });
 const { env, supplied, generated, reused, rotated } = await deployEnvironment({ root, options, declaration, setupManifest, adapter, settings, localOnlyKeys, answerInput });
 if (ownerInput.displayName !== undefined) env[adapter.input?.names?.name ?? 'displayName'] = ownerInput.displayName;
 const { createRedaction } = await shared('redaction.mjs');
 const redaction = createRedaction();
 const kinds = await settingKinds({ declaration, setupManifest });
 const addSecret = value => { redaction.addSecrets([value]); store.addSecrets?.([value]); };
 for (const value of kinds.privateValues(env)) addSecret(value);
 const environment = options.environment ?? 'production';
 // The hook uploads every value it is given: a generated secret it gets is the one the Worker keeps.
 if (!options.dryRun) await keepHookSecrets({ root, environment, declaration, setupManifest, env, generated, reused, rotated, again: deployAgain(options), report: (line, more) => store.report(line, more) });
 // A hook keeping the kit's record in its own state file named it; every kit
 // step after the hook (inspect, secret, record-owner) reads that record.
 let hookRecord = await hookState(root, environment);
 const command = async (verb, extra = [], values = env, more = {}) => {
  if (hookPreflight) throw invalid(`${path}: invalid-owner-declaration. A custom hook preflight cannot be used for a kit operation (${verb}).`);
  return owner([verb, '--declaration', path, '--environment', environment, ...(hookRecord ? ['--state', hookRecord] : []), ...(['dry-run', 'local-plan', 'deploy', 'health'].includes(verb) ? await deployProductArguments(root, productDirectory) : []), ...extra], values, { cwd: root, localOnlyKeys, signal: context.signal, ...more });
 };
 // A hook that deployed through the kit's standard record lets rer issue and
 // retire the setup token; a hook keeping an unnamed record of its own keeps its token.
 let recorded, verifying = false;
 const inspect = async (origin = deployed?.origin) => {
  const upload = observedReadiness(origin);
  const propagation = upload?.propagation;
  try {
   // A first link can precede the hook's return and its persisted pointer.
   // Use this origin's kit record for inspection and sign-in without saving it early.
   if (!deployed && upload) hookRecord = await validatedHookState(root, upload.state);
   return recorded = await command('inspect', [], env, {propagation});
  } catch (error) {
   if (!propagation && error.message === 'missing-owner-receipt') return;
   verifying = true;
   throw error;
  }
 };
 let observedClaims = [];
 let deployed, claimed, linked = false, linkResult, step = 'custom deploy';
 const link = async (token, origin) => {
  if (!linked) {
   const state = await inspect(origin);
   if (state?.origin && origin && state.origin !== origin) throw new Error('owner-claim-origin-mismatch');
   const signin = state ? () => command('signin', []) : deployed?.ownerSignin;
   linkResult = await linkDependencies?.(state?.origin ?? origin, token, signin, declaration, env);
   linked = true;
  }
  return linkResult;
 };
 try {
  // The hook reads that record (the one it named, or rer's own): settle a secret change an earlier run left pending first, and stop here, before the hook, if it cannot be.
  if (!options.dryRun && (hookRecord || await ownRecordExists(root, environment))) { step = 'settle the recorded secret change'; await command('settle'); step = 'custom deploy'; }
  let checkPairing;
  if (!options.dryRun && !hookPreflight && cloudflareCredentials.every(name => env[name]?.trim())) {
   step = 'read the Business pairing the live Worker holds';
   checkPairing = await keepHookPairing({ root, declaration, environment, state: hookRecord, env, signal: context.signal }, { again: deployAgain(options) });
   step = 'custom deploy';
  }
  const result = await observeOwner({ paths: ['/auth/bootstrap', adapter.hooks?.owner?.path, setupManifest?.steps?.find(item => item.type === 'owner-claim')?.path].filter(Boolean), inspect, beforeClaim: link, addSecret, deployed: () => deployed, tokenKey: setupManifest?.steps?.find(item => item.type === 'owner-claim')?.tokenField, report: line => store.report(line) }, async claims => {
   observedClaims = claims;
   const saved = { ...process.env };
   try {
    // The pairing's proof secret stays here: rer binds it itself once the hook is done.
    const { [pairingProof]: _, ...hookEnv } = env;
    Object.assign(process.env, hookEnv);
    // The hook builds and uploads by itself: it never sees the checkout's local settings.
    deployed = await withoutLocalSettings(root, { settings: [...(Array.isArray(adapter.settings) ? adapter.settings : []), adapter.hooks?.secrets?.file], operationToken: context.operationToken },
     () => runHook({ ...context, input: ownerInput.input, linkDependencies: async (origin, token) => link(token, origin) }));
   } finally {
    for (const key of Object.keys(process.env)) if (!Object.hasOwn(saved, key)) delete process.env[key];
    Object.assign(process.env, saved);
   }
   await deployProductArguments(root, productDirectory);
   await refuseLocalEnvOutput(root, adapter.devIdentity?.output, { uploaded: !options.dryRun });
   if (options.dryRun) {
    step = 'plan the deploy locally';
    // A hook that returned no kit state validated its own plan, and the declaration it names may be a stand-in a real deploy never plans against.
    if (hookPreflight && deployed?.deployed) throw invalid(`${path}: the custom hook reported a deployment during its offline preflight.`);
    const plan = deployed?.state ? (await command('local-plan')).plan : deployed?.plan;
    return dryRun({ ...deployed, plan }, ownerInput, { planned: false });
   }
   verifying = true;
   step = 'verify recorded deployment';
   await rememberHookState(root, environment, deployed?.state);
   hookRecord = await hookState(root, environment);
   const origin = hookOrigin(deployed);
   const uploaded = observedReadiness(origin);
   let state = await inspect(origin);
   if ((state?.origin ?? origin) !== origin || claims.some(item => item.origin !== origin)) throw new Error('owner-claim-origin-mismatch');
   verifying = false;
   step = 'check the Business pairing';
   await checkPairing?.(hookRecord);
   if (claims.some(item => !item.outcome)) { const error = new Error('owner-claim-failed'); error.ownerExchange = claims.find(item => !item.outcome); throw error; }
   const unsent = state ? unsentOptionalSecrets(declaration, env, state) : [];
   if (unsent.length) {
    step = `set ${unsent.join(', ')}, which the deploy hook did not send`;
    await command('secret', unsent.flatMap(name => ['--set', name]));
    store.report(unsentSecretsLine(unsent, path));
    step = 'verify updated deployment';
    state = await inspect(origin);
   }
   if (!options.dryRun && env[pairingProof]?.trim()) {
    if (!state) store.report(`${pairingProof} was not bound: this deploy hook keeps no rer deployment record, so rer cannot add a secret to its Worker. The Business cannot tell this tool from another server at its address.`, { names: [pairingProof] });
    else {
     step = 'bind the proof secret of the Business pairing';
     await command('pair');
     state = await inspect(origin);
    }
   }
   claimed = claims.at(-1)?.outcome;
   step = 'wait for the deployed source';
   verifying = true;
   // Without a kit record rer cannot tell a first upload from a later one, so an address that does not answer may be new.
   await waitForSource({ origin, sourceSha, signal: context.signal, propagation:uploaded?.propagation, newName: !state, report: line => store.report(line), versionId: state?.versionId ?? (!claims.length && !deployed.owner ? uploaded?.versionId : undefined) });
   verifying = false;
   step = 'claim owner';
   if (typeof deployed.setupToken === 'string' && deployed.setupToken) addSecret(deployed.setupToken);
   const sentSecrets = (uploaded?.sentSecrets ?? []).filter(binding => uploaded.propagation.matchesToken(binding, env[declaration.secrets.find(item => item.binding === binding)?.environment]));
   const kit = state ? { secret: (extra, values, options) => command('secret', extra, values, options), recordClaim: outcome => command('record-owner', ['--outcome', outcome]) } : { token: deployed.setupToken || undefined };
   claimed = await claimHostedOwner({ hook: adapter.hooks?.owner, setupManifest, declaration, deployed: { ...state, sentSecrets, propagation:deployed.propagation ?? uploaded?.propagation, origin, owner: claimed, observedOwner: () => claims.at(-1)?.outcome }, env, ...ownerInput, supplied, ...kit, addSecret, beforeClaim: token => link(token, origin), store, signal: context.signal });
   if (!linked) await link(undefined, origin);
   step = 'verify hosted setup';
   await checkHostedSetup({ origin, claimed: claimed ?? state?.ownerClaim?.outcome ?? claims.at(-1)?.outcome, signal: context.signal });
   step = 'check browser entry pages';
   const paths = await deployEntryPaths({ root, declaration, adapter, setupManifest });
   await checkHostedEntry({ origin, paths, options, signal: context.signal, redact: redaction.redact });
   const { setupToken: _, ...result } = deployed;
   return { ...result, ...(claimed ? { owner: claimed } : {}), dependenciesLinked: true };
  });
  if (claimed) store.report(`${claimed === 'claimed' ? 'Claimed the hosted owner' : 'The hosted owner was already claimed and was kept'}${recorded ? '; the one-time setup token was removed' : ''}. ${mailOff ? mailOffNotice(mailOff, environment, recorded?.liveSecrets) : `Sign in by email at ${result.origin}.`}`, { names: mailOff?.credentialNames });
  return result;
 } catch (error) {
  if (error instanceof DeployProductError) throw error;
  const again = deployAgain(options);
  const { commandFailure } = await shared('failures.mjs');
  if (!options.dryRun) {
   const redact = value => store.redact(redaction.redact(value));
   // Only a hook that deploys through the owner kit finishes from its record when it runs again.
   const finish = usesOwnerKit(adapter) ? again : undefined;
   const message = verifying ? hookVerificationFailure(error, step, redact, finish) : unverifiedHookFailure(error, redact, finish);
   if (message) throw commandFailure(message, {interruptedDeploy:context.signal?.aborted});
  }
  if (ownerTargetFailure(error)) throw commandFailure(redaction.redact(ownerTargetFailure(error)));
  const unfinished = unfinishedPutBack(error, putBackAgain(options), again);
  if (unfinished) throw commandFailure(redaction.redact(unfinished));
  const secrets = workersScopeMessage(error, redaction.redact) ?? secretFailureMessage(error);
  if (secrets) throw commandFailure(secrets);
  if (options.dryRun && error.message === 'missing-input') throw new RerError('missing_input', `Dry run cannot read the target secret bindings without ${error.inputs.join(' and ')}. Set the Cloudflare credentials in the environment or an owned 0600 --env-file, then run the same command again.`, 3);
  if (['check browser entry pages', 'check the Business pairing'].includes(step) && error instanceof RerError) throw error;
  if (error.hookFailure) throw commandFailure(store.redact?.(redaction.redact(error.message)) ?? redaction.redact(error.message));
  if (error instanceof RerError && !deployed?.deployed && !recorded) { error.message = store.redact?.(redaction.redact(error.message)) ?? redaction.redact(error.message); throw error; }
  const outcome = error.owner ?? claimed ?? observedClaims.at(-1)?.outcome;
  const state = deployed?.deployed || recorded ? `The application is deployed at ${deployed?.origin ?? recorded.origin}; ${outcome ? `owner ${outcome}` : 'owner claim is not confirmed'}${recorded ? '; setup token retirement is not confirmed' : ''}.` : options.dryRun ? 'The dry run did not finish; nothing was deployed.' : 'The custom deploy did not finish; inspect its deployment record before recovery.';
  const redact = value => store.redact?.(redaction.redact(value)) ?? redaction.redact(value);
  // A dry run whose own step stopped (a build, a seed's input check) has already printed why.
  // Say it once: which step, its exit code and the same dry run to repeat. Nothing is deployed.
  if (options.dryRun && Number.isInteger(error.childExitCode)) throw commandFailure(redact(`The dry run did not finish; nothing was deployed. ${error.message.split('\n', 1)[0].replace(', signal none.', '.')}\nWhat it printed above names the cause. Fix it and run ${again} again.`));
  const setup = hostedSetupFailure(error, { origin: deployed?.origin ?? recorded?.origin, again });
  if (setup) throw commandFailure(redact(setup));
  const refused = [providerFailure(error,redact), assetFailure(error)].filter(Boolean).join('; '), migration = migrationFailure(error, again);
  const exchange = error.ownerExchange ?? (error.message === 'owner-claim-failed' ? observedClaims.lastExchange ?? observedClaims.at(-1) : undefined);
  const ownerCause = ownerExchangeFailure(exchange);
  const d1Import = deployDiagnostic(error,redact)?.d1Import;
  const collision = await collisionNote({ error, root, environment: options.environment ?? 'production', redact });
  throw commandFailure(redact(`${state} Failed at ${step}: ${error.message}${refused ? ` (${refused})` : ''}${ownerCause ? ` (${ownerCause})` : ''}${error.cause ? ` (${error.cause})` : ''}.${typeof error.detail === 'string' ? ` ${error.detail}` : ''}${migration ? ` ${migration}` : ''} ${collision ?? `Fix the cause and run ${again} again using the same environment credentials.`} ${outcome && recorded ? `To retire the token without rebuilding: ${again} --unset-secret ${setupManifest?.steps?.find(item => item.type === 'owner-claim')?.tokenField ?? 'SETUP_TOKEN'}.` : ''}`), d1Import ? {d1Import} : {});
 }
}
