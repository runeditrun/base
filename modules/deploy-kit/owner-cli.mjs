import { confirmedPendingMail } from './pending-domain-mail.mjs';
import { checkingAPI, readinessWindow, rememberReadiness, readinessTimeout } from './readiness-window.mjs';
import { deploymentDiagnostics, deployDiagnostic } from './diagnostics.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { combinedSignal } from './cancellation.mjs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assert, hexId, uuid } from './validation.mjs';
import { regularBytes } from './artifact.mjs';
import { parseOwnerDeclaration } from './declaration.mjs';
import { packageBuild } from './prepare.mjs';
import { nameWait } from './deploy.mjs';
import { deployVersionBinding } from './render.mjs';
import { cloudflare } from './provider.mjs';
import { limitsForAccount, workerLimitsMessage } from './worker-limits.mjs';
import { ownerTarget, ownerStateTarget, recordedOwnerTarget, ownerResources, ownerWorkerName, ownerPlan, ownerDeploy, ownerHealth, settleOwnerState, matchesPendingUpload, checkWorkerIdentity, sameDeployment, localOnlyBinding, withStateLock, readOwnerState, writeOwnerState, workerSettings, withScopeHints, unsettledSecret, assertSettledReceipt } from './owner.mjs';
import { deploymentInspection } from './deployment-inspection.mjs';
import { activeWorker, secretBindings } from './worker.mjs';
import { requiredAccountName } from './account-name.mjs';
import { ownerSecret } from './owner-secret.mjs';
import { ownerTurnstile } from './turnstile.mjs';
import { removalPlan, removeInstallation } from './installation-remove.mjs';
import { checkPublicWorkerSecretChange, publicWorkerName } from './public-worker.mjs';
import { firstClaimMailbox, strandedFirstClaim, unidentifiedFirst, unverifiedFirstClaim } from './first-owner-claim.mjs';
import { assertRecipientDeployment, bootstrapMailbox, directOwnerFields } from './owner-recipient.mjs';
import { claimedOwnerEmail, ownerSignin } from './owner-signin.mjs';
import { memberSignin, closeSmokeAccount } from './member-signin.mjs';
import { ownerRekey } from './owner-rekey.mjs';
import { ownerPutBack } from './owner-put-back.mjs';
import { refuseLocalModels } from './local-only.mjs';
import { validateDatabaseMigrations } from './migrations.mjs';
import { publicOrigin } from './public-origin.mjs';
import { pairingMove, unfinishedPairing } from './pairing-move.mjs';
import { ownerEndPolicy } from './pairing-policy.mjs';
import { pairingEnd } from './pairing-end.mjs';
import { pairingProof, proofInput } from './pairing-proof.mjs';
import { asksOnly, ownerBusinessAccess } from './business-access.mjs';
import { BUSINESS_ACCESS, BUSINESS_ASK, businessAccessValues } from '../business-access/setting.mjs';
import { hasPairingTrust, importDoor, ownerPairingInputs, pairedBindings, pairingInputs, pairingTrust } from './pairing-inputs.mjs';
import { switchableDefaults } from '../../cli/deploy-settings.mjs';
import { uploadMinKBps } from './upload-timeout.mjs';
import { checkDomainMailReplacement, choosesMailProvider, domainMailEnvironment, mailSetting } from './domain-mail-input.mjs';
import { recordedDomainMail } from './recorded-domain-mail.mjs';
import { withMailInputs } from './mail-inputs.mjs';
import { holdsProviderSecret, mailOffDeclaration } from './switchable-setting.mjs';

// Dispatch is the provider's: on some accounts a new Cron starts only at the account scheduler's next refresh.
const cronNotice = fresh => fresh ? 'This Worker has a Cron Trigger. Cloudflare may take up to about two hours to start its first scheduled run on some accounts.'
  : 'The scheduled triggers were written. Cloudflare can miss scheduled runs until that has spread, up to 15 minutes by its documentation and longer on some accounts.';
const usage = 'usage: owner-cli.mjs deploy|dry-run|local-plan|health|remove|inspect|address|record-owner|signin|rekey|settle|turnstile|pair|unpair|business|end-policy --declaration <file> --environment <name> [--product <dir>] [--state <file>] [--outcome claimed|kept] | remove --dry-run | pair ... [--end INSTALLATION_ID] | business ... --access ask|ask-with-words|enter | secret ... --set NAME [--set NAME]|--unset NAME [--unset NAME]';

// The public offline command also contains legacy hooks that call kit dry-run.
// Keep their plan local without changing direct kit callers or real deploys.
const localPlans = new AsyncLocalStorage();
const ownerSignals = new AsyncLocalStorage();
const progressScope = new AsyncLocalStorage();
export const withOwnerDeploySignal = (signal, run) => ownerSignals.run(signal, run);
const execute = promisify(execFile);
export const withLocalDeployPlan = run => localPlans.run(true, run);

/** The owner's committed source and existing local build. Run the seed's build first. */
async function ownerArtifact(root, product, signal, declaration) {
  const git = async (...args) => {
    signal?.throwIfAborted();
    const grouped = process.platform !== 'win32';
    const pending = execute('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],detached:grouped});
    // Git may invoke a configured helper. End this invocation's entire process
    // group, and await execFile's close callback before returning cancellation.
    const abort = () => {
      if (!pending.child.pid) return;
      try { process.kill(grouped ? -pending.child.pid : pending.child.pid,'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') pending.child.kill('SIGKILL'); }
    };
    signal?.addEventListener('abort',abort,{once:true});
    if (signal?.aborted) abort();
    try { const result = await pending; signal?.throwIfAborted(); return result.stdout.trim(); }
    catch { signal?.throwIfAborted(); throw new Error('owner-source-not-a-git-checkout'); }
    finally { signal?.removeEventListener('abort',abort); }
  };
  const source = {sha:await git('rev-parse','HEAD'),tree:await git('rev-parse','HEAD^{tree}')};
  assert(!await git('status','--porcelain','--untracked-files=no'),'owner-source-not-committed');
  signal?.throwIfAborted();
  return packageBuild({root,source,runIdentity:{id:'0',attempt:'1'},productDirectory:product,declaration});
}

/** Inputs: CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN, plus the secrets the declaration names on first deploy. */
export async function main(argv = process.argv.slice(2), env = process.env, {fetch = globalThis.fetch, cwd = process.cwd(), healthOptions, propagation, settle, signal = ownerSignals.getStore(), localOnlyKeys = [], crons, notice = line => console.error(line), onCreated, signinAs, delegate, addSecret, expectedProvider, checkMail = false, deployPreflight = false, adoptSettings = false, inspectMailbox = false, beforeRemove, renewFirstClaim = false, automaticMail = false, ownerEmailField, ownerTokenField, ssoIssuer} = {}) {
  signal?.throwIfAborted();
  healthOptions = {...healthOptions,signal,...(healthOptions?.readiness ? {readiness:{...healthOptions.readiness,signal}} : {})};
  settle = {...settle,signal};
  let parsed;
  try { parsed = parseArgs({args:argv,allowPositionals:true,strict:true,options:{declaration:{type:'string'},environment:{type:'string'},product:{type:'string',default:''},state:{type:'string'},set:{type:'string',multiple:true},unset:{type:'string',multiple:true},outcome:{type:'string'},version:{type:'string'},'dry-run':{type:'boolean'},end:{type:'string',multiple:true},access:{type:'string'}}}); }
  catch { throw new Error('usage'); }
  const {positionals:[requestedCommand,...rest],values} = parsed;
  const command = localPlans.getStore() && requestedCommand === 'dry-run' ? 'local-plan' : requestedCommand;
  if (!['deploy','dry-run','local-plan','health','secret','remove','inspect','address','record-owner','signin','rekey','settle','turnstile','pair','unpair','business','end-policy','put-back'].includes(command) || rest.length || !values.declaration || !values.environment) throw new Error('usage');
  if (localPlans.getStore() && command !== 'local-plan') throw new Error('offline-deploy-refuses-provider-operation');
  if ((command === 'secret') !== (values.set !== undefined || values.unset !== undefined) || values.set !== undefined && values.unset !== undefined) throw new Error('usage');
  if (values.outcome !== undefined && command !== 'record-owner' || command === 'record-owner' && !['claimed','kept'].includes(values.outcome)) throw new Error('usage');
  if (command === 'put-back' ? !uuid(values.version) : values.version !== undefined) throw new Error('usage');
  if (values['dry-run'] && command !== 'remove') throw new Error('usage');
  if (values.end !== undefined && command !== 'pair') throw new Error('usage');
  if (command === 'business' ? !businessAccessValues.includes(values.access) : values.access !== undefined) throw new Error('usage');
  await refuseLocalModels(resolve(cwd));
  // Without credentials a removal's plan is what the record says.
  let recordOnly = false;
  if (command !== 'local-plan') {
    const missing = ['CLOUDFLARE_ACCOUNT_ID','CLOUDFLARE_API_TOKEN'].filter(key => typeof env[key] !== 'string' || !env[key].trim());
    recordOnly = Boolean(values['dry-run'] && missing.length);
    if (missing.length && !recordOnly) { const error = new Error('missing-input'); error.inputs = missing; throw error; }
    assert(recordOnly || hexId(env.CLOUDFLARE_ACCOUNT_ID) && !/[\r\n]/.test(env.CLOUDFLARE_API_TOKEN),'invalid-cloudflare-input');
  }
  const root = resolve(cwd);
  let source;
  try { source = await regularBytes(resolve(root,values.declaration),256 * 1024); }
  catch (error) { throw new Error(error.code === 'ENOENT' ? 'missing-owner-declaration' : 'invalid-owner-declaration'); }
  let declaration;
  try { declaration = await parseOwnerDeclaration(source, {declarationPath:values.declaration, environment:values.environment, localOnlyKeys}); }
  catch (error) { if (error instanceof SyntaxError) throw new Error('invalid-owner-declaration'); throw error; }
  // A declaration that names no crons deploys the Cron Triggers the seed's own Worker configuration declares (`crons`, read by rer).
  if (crons !== undefined && declaration.crons === undefined) declaration = {...declaration,crons:[...crons]};
  // Base's mail inputs the owner gives are bound as given, listed in deploy.json or not (mail-inputs.mjs).
  // Only the secrets the seed lists are reported as optional and unset; the mail inputs it does not list stay quiet.
  const listed = new Set(Array.isArray(declaration.secrets) ? declaration.secrets.map(item => item?.binding) : []);
  env = domainMailEnvironment(declaration, env);
  const providerInput = mailSetting(declaration, env, 'MAIL_PROVIDER');
  const planMail = ['deploy','health','dry-run','local-plan'].includes(command) || command === 'address' && checkMail;
  let restoredDomain = false;
  let publicOff = planMail && !automaticMail && providerInput === 'none';
  if (planMail) {
    const recorded = await recordedDomainMail(root, values.environment, values.state, declaration, env, {offline:command === 'local-plan', automaticMail, fetch, signal});
    declaration = recorded.declaration;
    restoredDomain = recorded.restoredDomain === true;
    publicOff ||= recorded.publicOff;
    if (recorded.retainedOff) env = {...env, ...recorded.retainedOff};
  }
  declaration = withMailInputs(declaration, env);
  // Mail off binds the plain MAIL_PROVIDER=none in place of the seed's setting, except over a provider the Worker
  // holds as a secret: a plain deploy keeps the mail secrets a Worker holds, and the owner changes a held provider with
  // --set-secret or --unset-secret. Only the deploy reads the Worker, just before it plans (switchable-setting.mjs).
  const declaredSetting = publicOff && declaration.secrets?.some(item => item?.binding === 'MAIL_PROVIDER') ? declaration : undefined;
  if (declaredSetting) declaration = mailOffDeclaration(declaredSetting);
  // Validate even direct kit invocations before any provider request or write.
  publicOrigin(declaration, env);
  const publicDefaults = await switchableDefaults(declaration);
  let planOptions = {localOnlyKeys,env,publicDefaults,declarationPath:values.declaration,listedSecrets:listed};
  if (command === 'dry-run' || command === 'local-plan') {
    const artifact = await packageBuild({root,source:{sha:'0'.repeat(40),tree:'0'.repeat(40)},runIdentity:{id:'0',attempt:'1'},productDirectory:values.product,declaration});
    const worker = ownerWorkerName(declaration.project,values.environment);
    const plan = ownerPlan({project:declaration.project,environment:values.environment,worker,origin:`https://${worker}.example.invalid`},declaration,artifact,planOptions);
    if (command === 'local-plan') for (const item of plan.d1) validateDatabaseMigrations(item);
    const deployVersion = deployVersionBinding(artifact.source);
    const pairingSettings = [...Object.keys(pairingInputs(env)), ...(proofInput(env) ? [pairingProof] : [])];
    // Show the released version beside the names. Other settings and migration SQL stay local.
    // Return before constructing a provider client or resolving an account.
    if (command === 'local-plan') return {ok:true,dryRun:true,deployed:false,plan:{
      worker:plan.worker,
      d1:plan.d1.map(({binding,name,migrations,ownerMigrations}) => ({binding,name,migrations:migrations.map(item => item.name),
        ...(ownerMigrations ? {ownerMigrations:ownerMigrations.map(group => ({ledger:group.ledger,migrations:group.migrations.map(item => item.name)}))} : {})})),
      r2:plan.r2,kv:plan.kv ?? [],queues:plan.queues,durableObjects:plan.durableObjects,services:plan.services ?? [],
      secrets:plan.secrets.map(({binding,optional}) => ({binding,optional:optional ?? false})),
      vars:[...Object.keys(plan.vars), ...(deployVersion ? [deployVersion.name] : [])],crons:plan.crons,
      ...(plan.publicWorker ? {publicWorker:plan.publicWorker.worker} : {}),
      ...(pairingSettings.length ? {pairingSettings} : {}),
      ...(deployVersion ? {deployVersion} : {}),
      ...(plan.send_email ? {send_email:plan.send_email.map(({name}) => name)} : {}),
      ...(plan.limits?.cpu_ms !== undefined ? {workersPaidLimits:{cpu_ms:plan.limits.cpu_ms}} : {}),
    }};
  }
  const statePath = values.state ? resolve(root,values.state) : join(root,'.rer','deploy',`${values.environment}.json`);
  if (recordOnly) {
    const target = await ownerStateTarget({},{project:declaration.project,environment:values.environment,statePath,offline:true});
    return {ok:true,dryRun:true,deployed:false,plan:await removalPlan({target,statePath,root,signal})};
  }
  // Removal has its own bounded R2 purge wait. The transport bounds response
  // reads without tying the delete request count to the object's count.
  // Token retirement or a settled secret update starts a different version.
  // Such a successor keeps the build checks but has its own readiness wait.
  let requestWindow = propagation?.uploaded && (!propagation.currentVersion || propagation.currentVersion() === propagation.versionId)
    ? propagation.window : undefined;
  const request = fetch;
  const guardedRequest = (input, init = {}) => {
    signal?.throwIfAborted();
    init.signal?.throwIfAborted();
    return request(input, init);
  };
  // The window bounds the wait for the Worker itself; a read of Cloudflare's API keeps its own limit.
  const requestSignal = read => {
    signal?.throwIfAborted();
    if (read || !requestWindow?.active) return signal;
    const remaining = requestWindow.remaining();
    if (!(remaining > 0)) throw readinessTimeout(requestWindow);
    return combinedSignal(signal, requestWindow.timeout(Math.max(1, Math.ceil(remaining))));
  };
  fetch = (input, init = {}) => {
    const requestAbort = combinedSignal(init.signal, requestSignal());
    requestAbort?.throwIfAborted();
    return request(input, {...init,signal:requestAbort});
  };
  // Transport must see the same outer signal when deciding whether to retry.
  let api = deploymentDiagnostics(cloudflare({accountId:env.CLOUDFLARE_ACCOUNT_ID,token:env.CLOUDFLARE_API_TOKEN,fetch:guardedRequest,requestSignal,minUploadKBps:uploadMinKBps(env),...(command === 'remove' ? {maxRequests:Infinity,removal:true} : {})}),{onCreated});
  if (requestWindow) api = checkingAPI(api,requestWindow);
  if (command === 'address') {
    // Before any write: where this deploy will answer (its recorded origin, else the account's workers.dev name for the
    // Worker), whether the Worker exists yet, and the secret names it holds (none before the first upload). Reads only.
    const target = await ownerStateTarget(api,{project:declaration.project,environment:values.environment,statePath});
    const settings = await workerSettings(api,target.worker);
    const state = await readOwnerState(statePath, target);
    if (checkMail && settings && (declaration.send_email || state.receipt?.config?.send_email || settings.bindings?.some(row => row.type === 'send_email'))) {
      const live = await activeWorker(api, target.worker);
      const pendingMail = !choosesMailProvider(declaration, env, providerInput) && matchesPendingUpload(state.pendingUpload, live) ? confirmedPendingMail(state.pendingUpload, live) : undefined;
      checkDomainMailReplacement(settings, declaration, env, false, {receipt:state.receipt, pendingMail, version:live?.version, providerInput});
    }
    const exists = settings !== null;
    const rows = exists ? await withScopeHints(api).request(`/workers/scripts/${target.worker}/secrets`) : [];
    assert(Array.isArray(rows), 'invalid-secret-list');
    let origin = target.origin ?? null;
    if (!origin && declaration.workersDev !== false) {
      origin = `https://${target.worker}.${await requiredAccountName(api)}.workers.dev`;
    }
    // Older receipts do not distinguish an automatic fallback from a deliberate off.
    const provider = settings?.bindings?.find(row => row.name === 'MAIL_PROVIDER');
    const unknownDecision = state.mailOff === undefined && (rows.some(row => row.name === 'MAIL_PROVIDER') || provider?.text === 'none');
    return {ok:true,origin,exists,keepMail:state.mailOff === true || Boolean(state.pendingUpload || state.pendingSecret) || unknownDecision,liveSecrets:rows.map(row => row.name)};
  }
  // Every follow-up uses the app record's resolved name, including native
  // uploaders' prefixes. Removal needs no routable origin or completed receipt.
  const target = command === 'signin'
    ? await recordedOwnerTarget(api,{project:declaration.project,environment:values.environment,statePath})
    : command === 'remove'
    ? await ownerStateTarget(api,{project:declaration.project,environment:values.environment,statePath})
    : await ownerTarget(api,{project:declaration.project,environment:values.environment,statePath});
  if (command === 'put-back') {
    const {receipt, unchanged} = await ownerPutBack({api,target,statePath,root:resolve(root,values.product),versionId:values.version,signal,notice,again:'the same rer deploy --put-back command'});
    return {deployed:true, origin:receipt.origin ?? target.origin, versionId:receipt.provider.versionId,
      deploymentId:receipt.provider.deploymentId, unchanged};
  }
  const planned = () => removalPlan({api,target,statePath,root,signal}).catch(error => { throw api.annotateFailure(error,'remove'); });
  if (values['dry-run']) return {ok:true,dryRun:true,deployed:false,plan:await planned()};
  // The caller saves what the plan names; a throw here deletes nothing.
  if (command === 'remove' && beforeRemove) await beforeRemove({plan:await planned(),api});
  if (command === 'remove') return {ok:true,...await removeInstallation({api,target,statePath,root,signal}).catch(error => { throw api.annotateFailure(error,'remove'); })};
  // A companion public Worker holds the same installation key: rer rotates it on the app Worker only.
  if (declaration.publicWorker && command === 'rekey')
    throw new Error(`rer rotates the installation key on the app Worker only, and this installation also has the page Worker ${publicWorkerName(target.worker,values.environment,declaration.publicWorker.suffix)}. Nothing was changed.`);
  if (command === 'rekey') return ownerRekey({api,target,statePath,declaration,env,notice});
  // The declared bot-check widget: made (by this token, or by the Business through `delegate`) and bound unless held.
  if (command === 'turnstile') return {ok:true,...await ownerTurnstile({api,target,statePath,declaration,delegate,addSecret,secretOptions:{fetch,healthOptions,settle,signal,notice}}).catch(error => { throw api.annotateFailure(error,'turnstile'); })};
  // After the trust is off: the agent policy the Business left in the tool's database (pairing-policy.mjs).
  if (command === 'end-policy') return {ok:true,...await ownerEndPolicy({api,target,statePath,settle})};
  // What the owner lets the Business do here (business-access.mjs): the link stays, under another name.
  if (command === 'business') return {ok:true,...await ownerBusinessAccess({api,target,statePath,access:values.access,declaration,expectedProvider,fetch,healthOptions,settle,signal,notice}).catch(error => { throw api.annotateFailure(error,'secrets'); })};
  if (command === 'pair') {
    // Trust beside the variable would be two links at once: the owner changes that by its name. Beside the secret alone it stays shut.
    if (asksOnly((await workerSettings(api,target.worker))?.bindings ?? [])) throw new Error('business-only-asks');
    // The Business pairing app.pair gives (its five trust settings, all public) bound as Worker variables on a copy of the
    // live version, with the proof secret of a pairing that has one (pairing-proof.mjs), as a full deploy would bind them:
    // no build, no migrations, every other setting kept. The import door changes with them only when the caller names it;
    // otherwise it keeps what the installation holds. `--end` names each other pairing the owner agreed to end (pairing-move.mjs).
    const absent = pairedBindings.filter(name => typeof env[name] !== 'string' || !env[name].trim());
    if (absent.length) { const error = new Error('missing-pairing-setting'); error.resource = absent.join(', '); throw error; }
    const {vars, doorSource} = ownerPairingInputs(env, Array.isArray(declaration.secrets) ? declaration.secrets : []);
    const changes = [...pairedBindings, ...(doorSource === 'explicit' ? [importDoor] : [])].map(binding => ({binding, value:vars[binding], plain:true}));
    const pairing = {proof:proofInput(env), ...pairingMove({given:env,originVar:declaration.originVar,targetOrigin:target.origin,agreed:values.end,granted:Boolean(process.env.RER_BUSINESS_GRANT)})};
    return {ok:true,...await ownerSecret({api,target,statePath,changes,pairing,expectedProvider,fetch,healthOptions,settle,signal,notice}).catch(error => {
      if (error.secretChange || pairing.finishing()) error.pairingUnfinished = pairing.others().length ? pairing.others() : undefined;
      throw api.annotateFailure(error,'secrets');
    })};
  }
  // The five trust settings, and the installer key they brought, taken off a copy of the live version. The import door stays.
  if (command === 'unpair') return {ok:true,...await ownerSecret({api,target,statePath,changes:[...pairedBindings, ...((await workerSettings(api,target.worker))?.bindings ?? []).map(row => row.name).filter(name => [BUSINESS_ASK,BUSINESS_ACCESS].includes(name))].map(binding => ({binding, plain:true})),
    pairing:pairingEnd({origin:target.origin,notice}),expectedProvider,fetch,healthOptions,settle,signal,notice}).catch(error => { throw api.annotateFailure(error,'secrets'); })};
  if (command === 'secret') {
    // Every named secret is changed in one Worker version, or none is.
    const named = [...new Set(values.set ?? values.unset)], declared = Array.isArray(declaration.secrets) ? declaration.secrets : [];
    const undeclared = named.filter(binding => !declared.some(entry => entry?.binding === binding));
    if (undeclared.length) { const error = new Error('undeclared-secret'); error.resource = undeclared.map(binding => `secret:${binding}`).join(', '); throw error; }
    const changes = named.map(binding => ({binding, value:values.set === undefined ? undefined : env[declared.find(entry => entry?.binding === binding).environment], ...(values.unset !== undefined && Object.hasOwn(publicDefaults,binding) ? {publicDefault:publicDefaults[binding]} : {})}));
    if (values.set !== undefined) for (const {binding,value} of changes) assert(typeof value === 'string' && value.trim(),`missing-secret-${binding}`);
    if (declaration.publicWorker) await checkPublicWorkerSecretChange(withScopeHints(api), publicWorkerName(target.worker,values.environment,declaration.publicWorker.suffix), named);
    return {ok:true,...await ownerSecret({api,target,statePath,changes,expectedProvider,automaticMail,renewFirstClaim,fetch,healthOptions,settle,signal,notice}).catch(error => { throw api.annotateFailure(error,'secrets'); })};
  }
  // A secret rer retired (the spent setup token) is no longer part of the plan.
  // A dry run only reads state: settling an interrupted change may write it.
  let state = command === 'dry-run' ? await readOwnerState(statePath,target) : await settleOwnerState({api,target,statePath,settle,notice});
  if (command === 'dry-run' && state.pendingSecret) throw unsettledSecret(state);
  // Settled or refused: a caller about to run foreign code never proceeds on an unsettled record.
  if (command === 'settle') { if (state.pendingSecret) throw unsettledSecret(state); return {ok:true}; }
  const {retiredSecrets = []} = state;
  if (command === 'record-owner') return withStateLock(statePath, async () => {
    const current = await readOwnerState(statePath, target);
    assertSettledReceipt(current);
    const live = await activeWorker(api, target.worker);
    assert(live && sameDeployment(live, current.receipt.provider), 'owned-resource-replaced');
    delete current.receipt.firstClaim;
    current.ownerClaim = { outcome: values.outcome };
    await writeOwnerState(statePath, current);
    return {ok:true, owner:values.outcome};
  });
  // The link is a credential: returned to the caller once, never written to the state file.
  // signinAs {as, sessionSecret}: the same link for a member instead (member-signin.mjs).
  // signinAs {close: true}: rer smoke's account goes inactive again after its run.
  if (command === 'signin' && signinAs?.close) return {ok:true,...await closeSmokeAccount({api,target,statePath,settle,notice}).catch(error => { throw api.annotateFailure(error,'signin'); })};
  if (command === 'signin') return {ok:true,...await (signinAs ? memberSignin({api,target,statePath,...signinAs,fetch,settle,notice}) : ownerSignin({api,target,statePath,settle,notice})).catch(error => { throw api.annotateFailure(error,'signin'); })};
  if (command === 'inspect') {
    assert(!localOnlyBinding(declaration, localOnlyKeys), 'local-only-binding');
    // An interrupted upload is finished by deploying again, so what precedes that deploy reads the Worker as it is.
    if (!(deployPreflight || adoptSettings) || !state.pendingUpload) assertSettledReceipt(state);
    let live = await activeWorker(api, target.worker);
    // Before a deploy, a Worker that differs only by what the deploy itself takes over is inspected as the deploy will
    // record it. Nothing is written here: the deploy proves it again and records it.
    if (adoptSettings && live && !state.pendingUpload && !sameDeployment(live, state.receipt.provider)) {
      state = structuredClone(state);
      live = await checkWorkerIdentity(withScopeHints(api), target.worker, state, async () => {}, {adoptSettings:true});
    }
    assertRecipientDeployment(state, live);
    // Compare this same settings read with the build, even if the local receipt
    // has been replaced since health passed. No new request or fresh deadline.
    propagation?.verifyDeployment?.(live);
    const rows = await withScopeHints(api).request(`/workers/scripts/${target.worker}/secrets`);
    propagation?.verifySecrets?.(live, rows);
    assert(Array.isArray(rows), 'invalid-secret-list');
    // Whatever mail this deploy selects, a proof left on an earlier version admits no bootstrap
    // while nobody owns the auth D1: this read precedes every hosted owner claim.
    const stranded = strandedFirstClaim(state);
    let ownerEmail = inspectMailbox || stranded ? await claimedOwnerEmail(api,state,live) : undefined;
    if (stranded && !ownerEmail) throw unverifiedFirstClaim();
    if (inspectMailbox && !ownerEmail && deployPreflight && ownerEmailField) {
      ownerEmail = await firstClaimMailbox(api,state,live,ownerResources(target,declaration).d1,ownerEmailField,bootstrapMailbox(declaration,env,ownerEmailField));
    }
    // A response can finish after the clock expires but before the abort timer fires.
    signal?.throwIfAborted();
    if (requestWindow?.active && requestWindow.remaining() <= 0) throw readinessTimeout(requestWindow);
    // Native uploaders record their configured app origin with the deployment identity.
    // A native hook must not advertise a restore across unverified secrets.
    const previous = state.receipt?.previous?.provider?.versionId;
    const proof = state.receipt?.settingsInheritance;
    const linked = proof && (proof.from === previous && proof.to === live.versionId || proof.to === previous && proof.from === live.versionId);
    const previousVersionId = rows.length && !linked ? undefined : previous;
    const sourceSha = state.receipt?.source?.sha;
    return {ok:true, origin:state.receipt?.origin ?? target.origin, versionId:live.versionId, deploymentId:live.deploymentId,
      ...(uuid(previousVersionId) ? {previousVersionId} : {}), ...(typeof sourceSha === 'string' ? {sourceSha} : {}),
      retiredSecrets, ownerClaim:state.ownerClaim, ...(inspectMailbox ? {ownerEmail} : {}), liveSecrets:rows.map(row => row.name)};
  }
  const artifact = await ownerArtifact(root,values.product,signal,declaration);
  if (declaredSetting && ['deploy','dry-run'].includes(command) && await holdsProviderSecret(withScopeHints(api),target.worker)) {
    declaration = declaredSetting;
    planOptions = {...planOptions,publicDefaults:await switchableDefaults(declaredSetting)};
  }
  const plan = ownerPlan(target,declaration,artifact,{...planOptions,retiredSecrets});
  if (command === 'dry-run') {
    const checked = withScopeHints(api);
    const limits = await limitsForAccount(checked, plan.limits, signal);
    const exists = await workerSettings(checked,target.worker) !== null;
    const {unset,defaulted} = await secretBindings(checked,target.worker,plan,env,exists);
    for (const item of defaulted) notice(secretDefaultNotice(item));
    return {ok:true,dryRun:true,deployed:false,optionalUnset:unset.filter(binding => listed.has(binding)),...(limits ? {limits} : {})};
  }
  if (command === 'health') {
    const readiness = {...(healthOptions?.now ? {clock:healthOptions.now} : {}), ...(healthOptions?.sleep ? {sleep:healthOptions.sleep} : {}),
      ...healthOptions?.readiness,signal,single:true,totalMs:30000,
      ...(propagation ? {window:propagation.window,freshUpload:propagation.uploaded && propagation.versionId === state.receipt?.provider.versionId} : {})};
    // Another request can reach an edge that a new name has not reached yet, also after its first answer.
    readiness.newName = Boolean(propagation?.newAddress);
    await withDeployProgress(notice, onProgress => ownerHealth({api,target,plan,statePath,fetch,healthOptions:{...healthOptions,readiness:{...readiness,onWaiting:nameWait(onProgress)},defaults:propagation?.defaults}})).catch(error=>{throw api.annotateFailure(error,'health');});
    return {ok:true,worker:target.worker,origin:target.origin};
  }
  // The fingerprint names every declared secret, retired ones too: an untouched repeat after the claim is a no-op.
  const declaredSecrets = retiredSecrets.length ? ownerPlan(target,declaration,artifact,planOptions).secrets : plan.secrets;
  const window = readinessWindow({...(healthOptions?.now ? {clock:healthOptions.now} : {}), ...(healthOptions?.sleep ? {sleep:healthOptions.sleep} : {}), ...healthOptions?.readiness,signal});
  requestWindow = window;
  if ((!state.receipt || state.receipt.firstClaim) && !ownerEmailField && plan.send_email?.[0]?.allowed_destination_addresses) {
    const fields = await directOwnerFields(root);
    ownerEmailField = fields.email;
    ownerTokenField = fields.token;
  }
  const {receipt,publicWorker,created,bucketsLeftOut,sentSecrets,unsetSecrets,defaults,defaultedSecrets,freshUpload,newAddress,schedulesWritten} = await withDeployProgress(notice, onProgress => ownerDeploy({api,target,plan,artifact,statePath,env,automaticMail,restoredDomain,providerInput,ownerEmailField,ownerTokenField,ssoIssuer,fetch,healthOptions,readiness:{...healthOptions?.readiness,window,signal},settle,declaredSecrets,onProgress,notice})).catch(error => {
    // Preflight (including adoption) can stop before the upload callback.
    if (signal?.aborted && !(error instanceof Error)) error = new Error('cancelled');
    if (window.active) error.readiness ??= {...window.conditions};
    else {
      if (state.pendingUpload) error.unverifiedUpload = true;
      if (unidentifiedFirst(state)) error.unidentifiedFirstUpload = true;
      if (state.owned.publicWorker?.pending) error.unverifiedPublicWorker = true;
    }
    api.annotateFailure(error,error.message.startsWith('missing-secret-') ? 'secrets' : undefined);
    throw error;
  });
  if (schedulesWritten) notice(cronNotice(freshUpload));
  for (const {binding,value} of defaultedSecrets) notice(`Secret ${binding}: rer sent the declared default ${JSON.stringify(value)}.`);
  for (const {binding,retried = []} of receipt.migrations) for (const name of retried) notice(`Migrations: retried ${name}: the earlier attempt was rolled back (D1 ${plan.d1.find(item => item.binding === binding).name}).`);
  // Optional secrets the Worker does not hold: never supplied, or removed with --unset.
  const optionalUnset = declaredSecrets.filter(item => item?.optional && listed.has(item.binding) && (unsetSecrets.includes(item.binding) || retiredSecrets.includes(item.binding))).map(item => item.binding);
  const result = {ok:true,changed:receipt.changed,worker:target.worker,origin:receipt.origin,versionId:receipt.provider.versionId,
    ...(publicWorker ? {publicWorker:{worker:publicWorker.worker,origin:publicWorker.origin}} : {}),created,...(bucketsLeftOut.length ? {bucketsLeftOut} : {}),sentSecrets,...(optionalUnset.length ? {optionalUnset} : {}),retiredSecrets,...(state.ownerClaim ? {ownerClaim:state.ownerClaim} : {}),state:statePath};
  const sentTokens = new Map(sentSecrets.map(binding => [binding,env[declaration.secrets.find(item => item.binding === binding)?.environment]]));
  // Public, but never part of the printed result: the caller keeps it for this environment's later deploys.
  const pairing = pairingTrust(receipt.config.vars);
  // A deploy binds the trust it was given or keeps; it never ends what the tool still stores of another Business.
  // The deploy is live by now, so a failed read says so and fails nothing.
  const unfinished = !hasPairingTrust(pairing) ? [] : await unfinishedPairing(withScopeHints(api), await readOwnerState(statePath,target), await activeWorker(api,target.worker))
    .catch(() => { signal?.throwIfAborted(); notice('Could not read which Business the tool is bound to. rer deploy --pair, with the pairing lines, reads it again and says so.'); return []; });
  // The choice can stand as the secret alone, after a deploy by an older rer. That a tool declares it says nothing: only the Worker does.
  const onlyAsks = Boolean(receipt.config.vars?.[BUSINESS_ASK]) || hasPairingTrust(pairing)
    && await workerSettings(api,target.worker).then(live => live?.bindings?.some(row => row.name === BUSINESS_ACCESS) === true, () => { signal?.throwIfAborted(); return false; });
  Object.defineProperties(result, {pairing:{value:pairing}, onlyAsks:{value:onlyAsks}, unfinishedPairing:{value:unfinished},
    newlyPaired:{value:receipt.changed && hasPairingTrust(pairing) && !hasPairingTrust(receipt.previous?.config?.vars)}});
  Object.defineProperty(result, 'propagation', {value: {window,uploaded:receipt.changed,freshUpload,newAddress,sentSecrets,versionId:receipt.provider.versionId,
    defaults, ...deploymentInspection(receipt, plan, {unsetSecrets, retiredSecrets, defaults}),
    matchesToken:(binding,token) => sentTokens.has(binding) && sentTokens.get(binding) === token}});
  rememberReadiness(result);
  return result;
}

// A declared default is public (the declaration holds it), so the line names it; a supplied value is never printed.
function secretDefaultNotice({binding,value}) {
  return `Secret ${binding}: the Worker holds none and none was supplied, so a deploy sets the deploy declaration's default ${JSON.stringify(value)}. To change it, deploy with --set-secret ${binding}.`;
}

// A native hook may call the kit in-process. Use one heartbeat and surface
// the kit's phase while it runs inside that hook.
export async function withDeployProgress(notice, deploy, initialPhase) {
  const outer = progressScope.getStore();
  if (outer) {
    const { phase: prior, detail } = outer;
    if (initialPhase) outer.progress(initialPhase, false);
    try { return await deploy(outer.progress); }
    finally { outer.progress(prior, false, detail); }
  }
  let timer;
  const state = {
    phase: undefined,
    detail: undefined,
    progress(phase, announce = true, detail) {
      clearInterval(timer);
      state.phase = phase;
      state.detail = detail;
      if (!phase) return;
      const started = performance.now();
      const label = () => detail ? `${phase} — ${detail()}` : phase;
      if (announce) notice(`Cloudflare deploy: ${label()}.`);
      timer = setInterval(() => {
        const seconds = Math.round((performance.now() - started) / 1000);
        notice(`Cloudflare deploy: ${label()} (${seconds}s elapsed).`);
      }, 30_000).unref();
    },
  };
  state.progress(initialPhase, false);
  try { return await progressScope.run(state, () => deploy(state.progress)); }
  finally { clearInterval(timer); }
}

/** Prints refusal codes and resource names only; never inputs, tokens or provider bodies. */
export function report(error) {
  const diagnostic = deployDiagnostic(error);
  const limitsMessage = workerLimitsMessage(error.message);
  if (limitsMessage) return {ok:false,...(diagnostic ?? {code:error.message}),message:limitsMessage};
  const names = values => Array.isArray(values) ? values.filter(value => typeof value === 'string' && /^(?:worker|d1|r2|kv|queues|durable-object):[a-zA-Z0-9_.-]{1,128}$/.test(value)) : [];
  const remaining = names(error.remaining), removed = names(error.removed);
  const removal = Array.isArray(error.remaining) ? {removed,remaining,message:`Removed ${removed.join(', ') || 'nothing'}; ${remaining.length} resources remain or could not be verified absent (${remaining.join(', ') || 'none named'}). Keep the deployment record and run the removal again after correcting the cause.`} : {};
  if (diagnostic) return {ok:false,...diagnostic,...removal,...(error.missingSecrets ? {missingSecrets:error.missingSecrets} : {})};
  if (error.message === 'missing-input') return {ok:false,code:'missing-input',inputs:error.inputs};
  if (error.message === 'usage') return {ok:false,code:'usage',usage};
  return {ok:false,code:/^[a-zA-Z0-9_-]{1,120}$/.test(error.message) ? error.message : 'owner-deploy-failed',...removal,...(error.resource ? {resource:error.resource} : {}),...(error.detail ? {detail:error.detail} : {}),...(error.missingSecrets ? {missingSecrets:error.missingSecrets} : {})};
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await main())); }
  catch (error) { console.error(JSON.stringify(report(error))); process.exitCode = error.message === 'local-only-binding' ? 4 : 1; }
}
