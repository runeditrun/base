import { uncertainMail } from './pending-domain-mail.mjs';
import { readinessWindow, checkingAPI } from './readiness-window.mjs';
import { uploadedWorker } from './uploaded-worker.mjs';
import { recordDeployFailure } from './diagnostics.mjs';
import { verifyServiceGrants } from './service-grants.mjs';
import { assert, hash, validatePlan } from './validation.mjs';
import { validateArtifact, publicAssetPaths } from './artifact.mjs';
import { validateDatabaseMigrations, migrateDatabase } from './migrations.mjs';
import { reconcileResources, reconcileTriggers, checkCronOwnership, reapplySchedules } from './resources.mjs';
import { activeWorker, secretBindings, uploadWorker, durableNamespaces, durableMigration, workerOrigin, verifyScheduledHandler, handlesSchedules } from './worker.mjs';
import { renderConfig, bindingsFor, publicBindings, verifyWorkerBindings } from './render.mjs';
import { verifyHealth } from './health.mjs';
import { hasPairingTrust, importDoor, omittedPairingBindings, pairedBindings } from './pairing-inputs.mjs';
import { showsProof } from './pairing-proof.mjs';
import { confirmPendingDoor, importDoorMatches, planResolvedDoor, retainImportDoor, unconfirmedImportDoor } from './import-door-setting.mjs';

/** Controller-owned plan, inert validated artifact bytes; no project imports or subprocesses.
 * `createResources` defaults to creating only without a prior receipt. Owner-account
 * mode creates owned resources itself first, then passes false. `uploadWithoutReceipt`
 * re-uploads an identical build when no receipt survived, instead of refusing the no-op.
 * `declaredSecrets` (default `plan.secrets`) are the secrets the fingerprint names: owner mode
 * passes the declaration's, so retiring the spent setup token leaves the build unchanged.
 * `ownerProof`: what happens to the pairing's proof secret (pairing-proof.mjs plannedProof), when anything does.
 * `locked`: the caller holds the install's deploy lock (owner mode), so migrate may retry a
 * claim on bytes a reviewed rewrite replaced.
 * `newAddress`: the Worker exists, but its address is still new (health-request.mjs newAddress). */
export async function deploy({api,plan,artifact,artifactSha256,previousReceipt,pendingUpload,resumeOnly=false,repeatOnly=false,createResources=!previousReceipt,uploadWithoutReceipt=false,provision,onResources,onReceipt,onHealth,readiness={},env={},fetch=globalThis.fetch,healthOptions={},declaredSecrets=plan.secrets,ownerProof,locked=false,newAddress=false,onProgress}) {
  validatePlan(plan); validateArtifact(artifact);
  await verifyServiceGrants(api, plan);
  for (const item of plan.d1) validateDatabaseMigrations(item);
  const existing = await activeWorker(api,plan.worker);
  const door = await retainImportDoor(api,plan,existing,pendingUpload,previousReceipt);
  plan = door.plan;
  // An ordinary upgrade must not publish code or apply migrations before
  // detecting schedules outside this plan. Check again at trigger reconciliation.
  if (existing) await checkCronOwnership(api,plan);
  // Resolve missing secrets before resource writes. Existing opaque values are retained unchanged.
  const resolved = planResolvedDoor(plan,await secretBindings(api,plan.worker,plan,env,Boolean(existing)));
  plan = resolved.plan;
  const secrets = resolved.secrets;
  if (door.retainSecret) assert(secrets.names.includes(importDoor), 'binding-readback-mismatch');
  const requirePendingUpload = door.checkPending && confirmPendingDoor(resolved, existing, pendingUpload, previousReceipt);
  if (provision) await provision(existing,secrets,{requirePendingUpload});
  const resources = await reconcileResources(api,plan,{create:createResources && !requirePendingUpload});
  // Check the entire resolved set before even the first database's ledger reads.
  if (onResources) await onResources(resources);
  const baseConfig = renderConfig(plan,resources,api.accountId,artifact.source,'',artifact.main,artifact.assets.length > 0);
  const fingerprint = hash({plan:{...plan,secrets:declaredSecrets},config:baseConfig,source:artifact.source,modules:artifact.modules.map(({path,sha256}) => ({path,sha256})),assets:artifact.assets.map(({path,sha256}) => ({path,sha256}))});
  // The door stays open over an unrecorded pending switch only as that upload's own plan.
  if (requirePendingUpload && pendingUpload.fingerprint !== fingerprint) throw unconfirmedImportDoor();
  const config = renderConfig(plan,resources,api.accountId,artifact.source,fingerprint,artifact.main,artifact.assets.length > 0);
  const bindings = bindingsFor(config,resources,plan);
  const defaults = publicBindings(secrets);
  const expected = [...bindings,...defaults];
  const namespaces = await durableNamespaces(api,plan);
  const migration = durableMigration(namespaces,existing);
  const priorFingerprint = existing?.settings.bindings.find(x => x.type === 'plain_text' && x.name === 'RER_DEPLOY_FINGERPRINT')?.text;
  const authenticated = previousReceipt?.fingerprint === fingerprint && previousReceipt.accountId === api.accountId && previousReceipt.worker === plan.worker && previousReceipt.provider?.versionId === existing?.versionId && previousReceipt.provider?.etag === existing?.etag && previousReceipt.provider?.deploymentId === existing?.deploymentId;
  const limitsMatch = Object.entries(plan.limits ?? {}).every(([key,value]) => existing?.settings.limits?.[key] === value);
  const priorBindings = (existing?.settings.bindings ?? []).map(({name}) => name);
  const changesPairing = Boolean(ownerProof) || omittedPairingBindings(plan.vars,[...priorBindings,...secrets.names]).length > 0;
  const doorMatches = importDoorMatches(plan,existing);
  const unchanged = priorFingerprint === fingerprint && limitsMatch && doorMatches && secrets.missing.length === 0 && !changesPairing && !migration && !(uploadWithoutReceipt && !authenticated);
  if (repeatOnly) assert(unchanged && previousReceipt?.fingerprint === fingerprint && previousReceipt?.provider?.versionId === existing?.versionId && previousReceipt?.provider?.etag === existing?.etag, 'repeat-deployment-drift');
  if (unchanged) {
    assert(previousReceipt?.fingerprint === fingerprint && previousReceipt.accountId === api.accountId && previousReceipt.worker === plan.worker && previousReceipt.provider?.versionId === existing.versionId && previousReceipt.provider?.etag === existing.etag && previousReceipt.provider?.deploymentId === existing.deploymentId, 'no-op-requires-authenticated-prior-receipt');
    verifyWorkerBindings(existing,expected);
  }
  // Owner mode already authenticated this pending version against its saved
  // intent. Finish its routing/triggers/receipt instead of publishing it twice.
  const resumedUpload = pendingUpload?.fingerprint === fingerprint && existing && limitsMatch && doorMatches && !changesPairing
    && pendingUpload.provider?.versionId === existing.versionId && pendingUpload.provider?.deploymentId === existing.deploymentId
    && pendingUpload.provider?.etag === existing.etag && existing.version?.annotations?.['workers/message'] === `rer-deploy:${fingerprint}`;
  // A legacy record's fingerprint authenticates the recovered plan even if
  // both provider endpoints omitted the same restriction. Never upload a guess.
  if (requirePendingUpload && !resumedUpload) throw unconfirmedImportDoor();
  if (resumeOnly && !resumedUpload) throw uncertainMail();
  if (resumedUpload) verifyWorkerBindings(existing,expected);
  // An upload replaces every binding but the held secrets. Name what somebody set
  // on the Worker itself before it goes; values are never printed.
  const removed = unchanged || resumedUpload ? [] : (existing?.settings.bindings ?? []).filter(({name,type}) => type !== 'secret_text' && !pairedBindings.includes(name)
    && !secrets.names.includes(name) && !expected.some(row => row.name === name)).map(({name}) => name);
  // rer bound the Business's installer keys itself, so no declaration names them: they end with the pairing.
  const ring = removed.indexOf('RER_AGENT_INSTALLER_KEYS');
  if (ring >= 0 && !hasPairingTrust(plan.vars) && !secrets.names.some(name => pairedBindings.includes(name))) {
    removed.splice(ring,1);
    onProgress?.('This upload removes RER_AGENT_INSTALLER_KEYS from the Worker: the Business this tool was paired with let its agents in with it, and that pairing has ended');
  }
  if (removed.length) onProgress?.(`This upload removes ${removed.join(', ')} from the Worker, because the deploy declaration does not name ${removed.length === 1 ? 'it' : 'them'}. To have a setting back, add it to vars in the declaration and deploy again; Cloudflare shows its value in this Worker's earlier versions`);
  const migrations = [];
  // A migration failure names its database, so the owner knows which one to inspect.
  for (const item of plan.d1) {
    let detail = `${item.name}: checking migration history`;
    onProgress?.('Checking and applying D1 migrations', true, () => detail);
    const {core,owners} = await migrateDatabase(api,resources.d1.find(x => x.binding === item.binding).id,item,{
      apply:!unchanged,upgrade:true,locked,
      onApplying: (name, index, total, end, last) => {
        detail = end > index ? `${item.name}: migrations ${index}–${end} of ${total} (${name} through ${last})`
          : `${item.name}: migration ${index} of ${total} (${name})`;
      },
      onReadback: () => { detail = `${item.name}: verifying migration history`; },
    }).catch(error => {
      error.resource ??= `d1:${item.name}`;
      throw error;
    });
    // Each owner ledger is recorded beside the core history, as its own entry.
    migrations.push({binding:item.binding,...core},...owners.map(owner => ({binding:item.binding,...owner})));
  }
  const window = readiness.window ?? readinessWindow({...(healthOptions.now ? {clock:healthOptions.now} : {}), ...(healthOptions.sleep ? {sleep:healthOptions.sleep} : {}), ...readiness});
  let upload;
  onProgress?.(unchanged || resumedUpload ? 'Verifying the deployed Worker' : 'Publishing the Worker and reconciling routes and triggers');
  if (!unchanged && !resumedUpload) upload = await uploadWorker(api,{plan,artifact,bindings,secrets,migration,fingerprint,ownerProof});
  // The uploaded version's readback has its own bound from the end of the upload.
  const published = unchanged || resumedUpload ? existing : await uploadedWorker({api,worker:plan.worker,upload,previous:existing,fingerprint,window:window.begin()}); assert(published,'missing-deployed-worker');
  if (plan.limits?.cpu_ms !== undefined) assert(published.settings.limits?.cpu_ms === plan.limits.cpu_ms, 'worker-cpu-limit-readback-mismatch');
  const verifyDeploymentBindings = worker => {
    verifyWorkerBindings(worker,expected);
    assert(!omittedPairingBindings(plan.vars,worker.settings.bindings.map(({name}) => name)).length,'stale-pairing-binding-readback');
    assert(showsProof(ownerProof,worker),'pairing-proof-readback-mismatch');
  };
  verifyDeploymentBindings(published);
  verifyScheduledHandler(published,plan);
  // Finish routing activation before applying schedules to this deployment.
  const origin = await workerOrigin(api,plan.worker,{enable:!unchanged,workersDev:plan.workersDev !== false,window});
  const host = origin ? new URL(origin).hostname : plan.worker;
  await reconcileTriggers(api,plan,resources,{mutate:!unchanged,mutateCrons:!repeatOnly,
    reapplyCrons:!repeatOnly && (reapplySchedules() || !unchanged && !handlesSchedules(existing)),host,window});
  const active = await activeWorker(api,plan.worker); assert(active,'missing-deployed-worker');
  assert(active.versionId === published.versionId && active.deploymentId === published.deploymentId && active.etag === published.etag,'deployment-changed-during-triggers');
  verifyDeploymentBindings(active);
  verifyScheduledHandler(active,plan);
  // The 90 s readiness window times only the wait for the activated Worker: it starts once its route is on and its
  // schedules are applied and read back, however long Cloudflare took to apply them. The provider reads after it keep their own limits (checkingAPI).
  if (!unchanged) {
    Object.assign(window.conditions,{route:origin ? 'on' : 'none',schedules:[...plan.crons]});
    window.start(); api = checkingAPI(api, window);
  }
  const receipt = {version:1,accountId:api.accountId,worker:plan.worker,origin,source:artifact.source,run:artifact.run,artifactSha256,configSha256:hash(config),fingerprint,config,resources,
    durableObjects:await durableNamespaces(api,plan,{requireAll:true}),secrets:plan.secrets.map(x => x.binding),migrations,
    provider:{versionId:active.versionId,deploymentId:active.deploymentId,etag:active.etag},changed:!unchanged};
  if (!Object.hasOwn(config.vars, importDoor) && (receipt.secrets.includes(importDoor) || secrets.names.includes(importDoor))) {
    receipt.importDoor = secrets.names.includes(importDoor) || secrets.bindings.some(row => row.name === importDoor) ? 'secret_text' : 'absent';
  }
  if (onReceipt) await onReceipt(receipt);
  // One built file proves the Worker hands static assets to the browser (assets run behind it).
  const asset = publicAssetPaths(artifact.assets.map(x => x.path))[0];
  onProgress?.('Checking deployment health');
  try {
    const name = {newName:newAddress || !existing,onWaiting:onProgress && nameWait(onProgress)};
    if (unchanged) await verifyHealth({...healthOptions,defaults,api,plan,receipt,fetch,asset,...name});
    else await firstHealth({api,plan,receipt,fetch,healthOptions:{...healthOptions,defaults},readiness:{...readiness,window,freshUpload:!existing,...name},onHealth,asset});
  } catch (error) { throw recordDeployFailure(error,{step:'health',...(error.code ? {code:error.code,output:error.message} : {})}); }
  return receipt;
}

/** Say once that a new address is awaited; the heartbeat repeats it with the last answer. */
export function nameWait(onProgress) {
  let last;
  return (host, answer) => {
    if (host === null) { last = undefined; return onProgress(`The new address answers; checking deployment health`); }
    const first = last === undefined; last = answer;
    if (first) onProgress(`Waiting for the new address ${host} to answer, which can take a few minutes`, true, () => `last answer: ${last}`);
  };
}

// Response prefixes belong only in the caller's redacted diagnostic, never in
// the ownership record: an unhealthy app may echo a secret, as the secret command also keeps.
const recorded = attempts => attempts.map(({body:_,...attempt}) => attempt);

/** After an upload the route may take a while to appear: wait for /health with a bound and
 * record every attempt in `receipt.health`. `onHealth(receipt)` runs after each attempt and at the end. */
async function firstHealth({api,plan,receipt,fetch,healthOptions,readiness,onHealth,asset}) {
  receipt.health = {ok:false,attempts:[]};
  const {now,sleep,...options} = healthOptions;
  const wait = {...(now ? {clock:now} : {}),...(sleep ? {sleep} : {}),...readiness,onAttempt:async (_attempt,attempts) => {
    receipt.health.attempts = recorded(attempts);
    if (onHealth) await onHealth(receipt);
  }};
  try {
    const health = await verifyHealth({...options,api,plan,receipt,fetch,readiness:wait,asset});
    receipt.health = health.attempts ? {...health,attempts:recorded(health.attempts)} : health;
  }
  catch (error) {
    receipt.health.ok = false; receipt.health.errorClass = error.message;
    if (onHealth) await onHealth(receipt);
    error.receipt = receipt;
    throw error;
  }
  if (onHealth) await onHealth(receipt);
}
