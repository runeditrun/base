import { assert, hash, uuid } from './validation.mjs';
import { moduleType, validateArtifact } from './artifact.mjs';
import { deploymentFingerprint } from './deploy.mjs';
import { bindingsFor, renderConfig, verifyBindings } from './render.mjs';
import { reconcileResources, checkCronOwnership } from './resources.mjs';
import { activeWorker, durableNamespaces, secretBindings, verifyScheduledHandler, workerForm } from './worker.mjs';
import { ownerDeploymentPlans, ownerTarget, sameDeployment, uploadMessage } from './owner.mjs';
import { accountPlan } from './worker-limits.mjs';
import { switchableDefaults } from '../../cli/deploy-settings.mjs';
import { pairedBindings } from './pairing-inputs.mjs';
import { heldFirstClaim } from './first-owner-claim.mjs';
import { provisionInstallerKey } from './installer-key.mjs';
import { receiptDoor, verifyImportDoor } from './import-door-receipt.mjs';
import { planResolvedDoor, retainImportDoor } from './import-door-setting.mjs';

function checkRuntime(runtime, config) {
  assert(runtime?.compatibility_date === config.compatibility_date &&
    Array.isArray(runtime.compatibility_flags) && hash(runtime.compatibility_flags) === hash(config.compatibility_flags) &&
    hash(runtime.limits ?? null) === hash(config.limits ?? null) &&
    runtime.placement === undefined && runtime.usage_model === undefined, 'held-runtime-mismatch');
}

function exactBindings(rows, wanted) {
  verifyBindings(rows, wanted);
  const sorted = list => [...list].sort((a,b) => a.name.localeCompare(b.name));
  assert(hash(sorted(rows)) === hash(sorted(wanted)), 'held-bindings-changed');
}

async function checkModules(api, worker, versionId, artifact) {
  const {entry, parts} = await api.workerContent(worker, versionId);
  assert(entry === artifact.main && [...parts].length === artifact.modules.length, 'held-worker-content');
  for (const {path,sha256} of artifact.modules) {
    const file = parts.get(path);
    assert(file?.type === moduleType(path) && hash(Buffer.from(await file.arrayBuffer())) === sha256, 'held-worker-content');
  }
}

// Preserve the installation. No provisioning, settings adoption, first claim,
// key creation, replacement pairing, changed secret inputs or new namespaces.
export async function heldWorker({api, target, state, statePath, declaration, env, localOnlyKeys, artifact, signal}) {
  validateArtifact(artifact);
  const options = {env,localOnlyKeys,publicDefaults:await switchableDefaults(declaration)};
  let {plan,declaredSecrets} = ownerDeploymentPlans(target,declaration,artifact,options,state);
  const {worker,accountId,origin} = target;
  const prior = state.receipt, {resources} = prior;
  assert(state.owned.worker?.status === 'created' && !state.versionUpdate && !heldFirstClaim(state) &&
    !state.owned.publicWorker && !plan.publicWorker && !plan.services && !plan.send_email && !plan.kv?.length &&
    !plan.queues.length && !plan.r2.length && plan.d1.length === 1 && !plan.d1[0].readReplication &&
    plan.workersDev !== false && resources.d1.length === 1 && prior.config && prior.origin === origin &&
    prior.accountId === accountId && prior.worker === worker && prior.configSha256 === hash(prior.config) &&
    prior.config.vars.RER_DEPLOY_FINGERPRINT === prior.fingerprint &&
    prior.config.vars.RER_DEPLOY_SOURCE === prior.source.sha, 'unsupported-held-installation');
  assert(prior.health?.ok === true && uuid(prior.provider?.versionId) &&
    prior.health.versionId === prior.provider.versionId, 'held-health-mismatch');
  const path = '/workers/scripts/' + worker;
  const vars = prior.config.vars;
  const paired = pairedBindings.some(name => Object.hasOwn(vars,name)) || state.installerKey || vars.RER_AGENT_INSTALLER_KEYS;
  if (paired) {
    assert(state.installerKey?.business && plan.installerJob === state.installerKey.job &&
      vars.RER_AGENT_INSTALLER_KEYS && vars.RER_OWNER_CLAIM_INSTALLATION_ID, 'held-installer-required');
    plan.vars = {...plan.vars, RER_AGENT_INSTALLER_KEYS:vars.RER_AGENT_INSTALLER_KEYS};
  }
  // Use the ordinary resolved plan and the original declarations for the
  // fingerprint. A saved default cannot override an installed off switch.
  plan = await accountPlan(api,plan,signal);
  const live = await activeWorker(api,worker);
  assert(live, 'held-deployment-changed');
  verifyImportDoor(live,receiptDoor(prior,live) ?? 'absent');
  const door = await retainImportDoor(api,plan,live,undefined,prior);
  const resolved = planResolvedDoor(door.plan,await secretBindings(api,worker,door.plan,{},true));
  plan = resolved.plan;
  const {secrets} = resolved;
  assert(!secrets.missing.length && secrets.bindings.every(row => row.type === 'inherit') &&
    secrets.names.length === secrets.bindings.length &&
    !secrets.names.some(name => pairedBindings.includes(name) || state.retiredSecrets?.includes(name)),
  'held-secret-change');
  const opaque = [...secrets.names].sort().map(name => ({name,type:'secret_text'}));
  const fingerprint = deploymentFingerprint(plan,resources,accountId,artifact,declaredSecrets);
  const config = renderConfig(plan,resources,accountId,artifact.source,fingerprint,artifact.main,artifact.assets.length > 0);
  const fixed = value => {
    const vars = {...value.vars};
    for (const key of ['RER_DEPLOY_SOURCE','RER_DEPLOY_VERSION','RER_DEPLOY_FINGERPRINT']) delete vars[key];
    return {...value,vars};
  };
  assert(hash(fixed(config)) === hash(fixed(prior.config)), 'held-settings-change');
  const bindings = bindingsFor(config,resources,plan);
  const old = [...bindingsFor(prior.config,resources,plan),...opaque], next = [...bindings,...opaque];
  const unchanged = prior.fingerprint === fingerprint;
  if (unchanged) assert(hash(config) === prior.configSha256, 'held-settings-change');
  async function inspect({candidate,active,route,crons}) {
    const resolved = await ownerTarget(api,target);
    assert(resolved.worker === worker && resolved.origin === origin, 'held-target-mismatch');
    assert(hash(await reconcileResources(api,plan,{create:false})) === hash(resources) &&
      hash(await durableNamespaces(api,plan,{requireAll:true})) === hash(prior.durableObjects), 'held-resources-changed');
    const live = await activeWorker(api,worker);
    assert(live && sameDeployment(live,active ?? prior.provider), 'held-deployment-changed');
    // Script settings follow the newest upload. Only the allocation names
    // the serving version, which can still be the incumbent throughout SQL.
    checkRuntime(live.version.resources.script_runtime,active ? config : prior.config);
    checkRuntime(live.settings,candidate ? config : prior.config);
    verifyScheduledHandler(live,plan);
    exactBindings(live.version.resources.bindings,active ? next : old);
    exactBindings(live.settings.bindings,candidate ? next : old);
    exactBindings(await api.request(path+'/secrets'),opaque);
    const latest = (await api.request(path+'/versions')).items;
    assert(latest?.[0]?.id === (candidate ?? prior.provider).versionId &&
      (!candidate || unchanged || latest[1]?.id === prior.provider.versionId), 'held-version-chain');
    if (paired) {
      const ring = await provisionInstallerKey({target,plan,live,state,statePath,signal});
      assert(ring === vars.RER_AGENT_INSTALLER_KEYS, 'held-installer-changed');
    }
    if (unchanged) {
      // Rotation can change the annotation of the exact healthy deployment.
      // Authenticate its bytes even before creating the maintenance journal.
      assert(!candidate || candidate.versionId === live.versionId && candidate.etag === live.etag, 'held-version-mismatch');
      await checkModules(api,worker,live.versionId,artifact);
    } else if (candidate) {
      assert(uuid(candidate.versionId) && candidate.versionId !== prior.provider.versionId, 'held-version-mismatch');
      const version = await api.request(path+'/versions/'+candidate.versionId);
      const {script,script_runtime:runtime} = version.resources;
      assert(version.id === candidate.versionId && script.etag === candidate.etag &&
        version.annotations?.['workers/message'] === uploadMessage(fingerprint), 'held-version-mismatch');
      checkRuntime(runtime,config);
      exactBindings(version.resources.bindings,next);
      verifyScheduledHandler({version},plan);
      await checkModules(api,worker,candidate.versionId,artifact);
    }
    const domain = await api.request(path+'/subdomain');
    assert(domain.enabled === route && domain.previews_enabled === false &&
      hash(await checkCronOwnership(api,plan)) === hash(crons ? [...plan.crons].sort() : []), 'held-ingress-changed');
  }
  async function upload(client) {
    const body = await workerForm(client,{plan,artifact,bindings,secrets,fingerprint,explicitInheritance:true});
    const version = await client.request(path+'/versions',{method:'POST',body});
    assert(uuid(version.id) && typeof version.resources?.script?.etag === 'string' && version.resources.script.etag, 'held-upload-unconfirmed');
    return {versionId:version.id,etag:version.resources.script.etag};
  }
  return {path, plan, secrets, config, fingerprint, unchanged, inspect, upload, bindingsHash:hash(next)};
}
