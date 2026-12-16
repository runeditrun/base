import { assert, hash, uuid } from './validation.mjs';
import { heldAuthority } from './held-authority.mjs';
import { heldMigrations } from './held-migrations.mjs';
import { heldWorker } from './held-worker.mjs';
import { combinedSignal } from './cancellation.mjs';
import { verifyHealth } from './health.mjs';
import { publicAssetPaths } from './artifact.mjs';
import { recordDeployedDoor } from './import-door-receipt.mjs';
import { completeHeld } from './held-completion.mjs';

// The ordinary owner file becomes a version older runners cannot consume.
// The provider can commit after this process dies. Only a proven SQL boundary
// can resolve a missing reply here. Never infer an upload or activation by mark.
export async function runHeld(options) {
  const {api, state, statePath, target, artifact, maintenance, activate, save, signal, fetch} = options;
  const prior = state.receipt;
  const worker = await heldWorker(options);
  const {plan} = worker;
  const sql = heldMigrations(api, prior, plan.d1[0], artifact);
  const identity = {target, previous:prior.provider, receipt:hash(prior), database:prior.resources.d1[0],
    controllerKit:options.controllerKit, declaration:hash(options.declaration), retiredSecrets:hash(state.retiredSecrets ?? []),
    namespaces:prior.durableObjects, artifact:hash(artifact), fingerprint:worker.fingerprint, bindings:worker.bindingsHash,
    history:hash(sql.record.history), start:sql.start, end:sql.end};
  const {binding, operation, installation, schemas, check, evidence} = heldAuthority(maintenance, identity, activate, signal);
  assert(!activate || typeof fetch === 'function', 'private-health-transport-required');
  const paired = prior.config.vars.RER_OWNER_CLAIM_INSTALLATION_ID;
  assert(!paired || paired === installation, 'held-installation-mismatch');
  assert(state.lastMaintenance?.operation !== operation, 'finished-maintenance');
  if (!state.held) {
    assert(!activate, 'held-deployment-required');
    const initial = {operation,binding,evidence,count:sql.start,route:false,crons:false,ready:false};
    const fresh = await check('begin',initial);
    await worker.inspect(initial);
    fresh();
    state.version = 2;
    state.held = initial;
    await save();
  }
  const held = state.held;
  assert(held.operation === operation && held.binding === binding && hash(held.evidence) === hash(evidence), 'held-identity-mismatch');
  assert(held.pending === undefined || held.pending === 'migration', 'uncertain-held-change');
  assert(Number.isSafeInteger(held.count) && held.count >= sql.start && held.count <= sql.end &&
    [held.route,held.crons,held.ready].every(value => typeof value === 'boolean') &&
    (!held.ready || held.candidate && held.count === sql.end) &&
    (!held.active || held.active.versionId === held.candidate?.versionId && held.active.etag === held.candidate.etag) &&
    (held.completion === undefined || held.ready && held.route && (held.crons || !plan.crons.length) && !held.pending) &&
    (!held.route || held.active) && (!held.crons || held.route), 'invalid-held-record');
  assert(activate ? held.ready && held.candidate && held.count === sql.end && !held.pending :
    !held.active && held.route === false && held.crons === false, 'wrong-held-phase');

  // Readback precedes each authorization. Platform must keep the fence even
  // after expiry, cancellation, lost replies or a change of controller.
  async function confirm(step) {
    await worker.inspect(held);
    // An active ingest can commit between any two reads. Only a bookmark
    // poll can proceed without establishing a settled prefix.
    if (step !== 'poll-migration') await sql.verify(held.count, schemas);
    return check(step,held);
  }
  async function change(step, send) {
    await confirm('prepare-'+step);
    held.pending = step;
    await save();
    const client = api.guarded(poll => confirm(step === 'migration' && poll ? 'poll-migration' : step));
    await send(client);
    // Keep the answered IDs for reconciliation even if readback or the next
    // grant fails. A pending response still cannot authorize another write.
    if (step !== 'migration') await save();
    await confirm('verify-'+step);
    delete held.pending;
    await save();
  }
  await check('resume',held);
  if (held.pending === 'migration') {
    held.count++;
    await confirm('reconcile-committed-migration');
    delete held.pending;
    await save();
  }

  if (!activate) {
    assert(!held.candidate || held.count === sql.end, 'invalid-held-prefix');
    while (held.count < sql.end) {
      await change('migration',async client => {
        await sql.apply(client, held.count);
        held.count++;
      });
    }
    if (!held.candidate) {
      if (worker.unchanged) {
        const {versionId,etag} = prior.provider;
        held.candidate = {versionId,etag};
      } else await change('version',async client => { held.candidate = await worker.upload(client); });
    }
    const fresh = await confirm('held');
    held.ready = true;
    await save();
    fresh();
    return {status:'held', operation, candidate:held.candidate, migrations:held.count};
  }

  const {candidate} = held;
  if (!held.active) {
    if (worker.unchanged) held.active = prior.provider;
    else await change('allocation',async client => {
      const result = await client.request(worker.path+'/deployments',{method:'POST',
        body:{strategy:'percentage', versions:[{version_id:candidate.versionId,percentage:100}]}});
      assert(uuid(result.id) && result.id !== prior.provider.deploymentId, 'held-allocation-unconfirmed');
      held.active = {...candidate,deploymentId:result.id};
    });
  }
  if (!held.route) await change('route',async client => {
    await client.request(worker.path+'/subdomain',{method:'POST',body:{enabled:true,previews_enabled:false}});
    held.route = true;
  });
  if (!held.crons && plan.crons.length) await change('schedules',async client => {
    await client.request(worker.path+'/schedules',{method:'PUT',body:plan.crons.map(cron => ({cron}))});
    held.crons = true;
  });

  const base = {...prior};
  delete base.previous;
  delete base.settingsInheritance;
  const receipt = worker.unchanged ? {...prior} : {...base,previous:base,source:artifact.source,run:artifact.run,
    artifactSha256:identity.artifact,config:worker.config,configSha256:hash(worker.config),fingerprint:worker.fingerprint,
    provider:held.active,changed:true,migrations:[sql.record],secrets:plan.secrets.map(row => row.binding),
    settingsInheritance:{from:prior.provider.versionId,to:candidate.versionId}};
  if (!worker.unchanged) recordDeployedDoor(receipt,worker.secrets);
  if (held.completion) receipt.health = held.completion.health;
  else {
    await confirm('health');
    // Loss of authority ends the entire health retry window.
    const revoked = new AbortController();
    receipt.health = await verifyHealth({api,plan,receipt,signal:combinedSignal(signal,revoked.signal),
      asset:publicAssetPaths(artifact.assets.map(row => row.path))[0],
      fetch:async (...args) => {
        try { await check('probe',held); }
        catch (error) { revoked.abort(error); throw error; }
        return fetch(...args);
      }});
  }
  await completeHeld({statePath,state,receipt,save,confirm});
  return {status:'activated',operation,receipt};
}
