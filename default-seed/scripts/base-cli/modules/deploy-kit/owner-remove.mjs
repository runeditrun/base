import { pause } from './cancellation.mjs';
import { checkBucket, requireBucketIdentity, removeOwnedBucket } from './r2-remove.mjs';
import { rm } from 'node:fs/promises';
import { assert } from './validation.mjs';
import { resourceKinds, findResource } from './resources.mjs';
import { deleteWorker } from './teardown.mjs';
import { recordDeployFailure } from './diagnostics.mjs';
import { listRemovalResources, recordedRow, receiptBindings, queueConsumers, removalNamespaces, removalResources } from './removal-inventory.mjs';
import { query } from './migrations.mjs';
import { KINDS, readOwnerState, writeOwnerState, withStateLock, withScopeHints, withSettledLists, workerSettings, checkWorkerIdentity, deploymentIdentity, resourceId, checkResourceIdentity, refuse, settlePendingSecret, unsettledSecret } from './owner.mjs';

const resourcePath = {
  d1:'/d1/database',
  kv:'/storage/kv/namespaces',
  queues:'/queues',
};

/** A resource whose create response was lost (still `pending` in the state file) may be
 * rer's or someone else's. It is removed only under this environment's derived name and
 * once it is confirmed empty: a D1 with no tables or a KV namespace with no keys. R2 always
 * requires a confirmed creation identity. A queue's backlog cannot be read, so an uncertain queue refuses with its own code. */
async function confirmEmpty(api, worker, kind, name, id, dryRun, signal) {
  if (!name.startsWith(`${worker}-`)) throw refuse('uncertain-resource-create', kind, name);
  if (kind === 'queues') throw refuse('uncertain-resource-unverifiable', kind, name);
  if (kind === 'd1') {
    // D1 exposes its tables through POST /query. Preview uses GETs only.
    if (dryRun) throw refuse('uncertain-resource-unverifiable', kind, name);
    const statements = await query(api, id, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite~_%' ESCAPE '~' AND name NOT LIKE '~_cf~_%' ESCAPE '~'", signal);
    assert(statements.length === 1, 'd1-query-failed');
    if (statements[0].results.length) throw refuse('uncertain-resource-not-empty', kind, name);
  }
  if (kind === 'kv') {
    const keys = await api.request(`/storage/kv/namespaces/${id}/keys?limit=10`, {signal});
    assert(Array.isArray(keys), 'invalid-kv-key-list');
    if (keys.length) throw refuse('uncertain-resource-not-empty', kind, name);
  }
}

async function removeById(api, worker, {kind, name, id, entry}, signal) {
  const path = `${resourcePath[kind]}/${id}`;
  let beforeRetry;
  if (entry.status === 'pending') {
    beforeRetry = async checkSignal => {
      const row = await api.request(path, {signal:checkSignal});
      if (row?.[resourceKinds[kind].key] !== name || resourceId(kind, row) !== id) throw refuse('uncertain-resource-create', kind, name);
      await confirmEmpty(api, worker, kind, name, id, false, checkSignal);
    };
    await beforeRetry(signal);
  }
  await api.request(path, {method:'DELETE', signal, beforeRetry});
}

// The preflight already verified the version and its etag. Send one fresh read of
// the active deployment just before a named write, without paging through its history.
async function recheckWorker(api, worker, expected, signal) {
  const {result} = await api.envelope(`/workers/scripts/${worker}/deployments?page=1&per_page=1`, {signal});
  if (Array.isArray(result?.deployments) && !result.deployments.length) throw refuse('owned-resource-missing', 'worker', worker);
  const deployment = result?.deployments?.[0], version = deployment?.versions?.[0];
  if (deployment?.id === expected.deploymentId && deployment.versions?.length === 1 && version?.percentage === 100 && version.version_id === expected.versionId) return;
  throw Object.assign(refuse('owned-resource-replaced', 'worker', worker), {observed:{versionId:version?.version_id, expected:expected.versionId}});
}

/** Delete exactly what this environment's state file says rer created: the Worker (its
 * schedules first; its Durable Objects go with it), then each D1, R2, KV and queue,
 * each only while it is still the one rer created. Read back that each is gone, then
 * drop the state file. Nothing else in the account is touched. Ownership is checked for
 * everything before the first delete; a replaced or uncertain resource refuses it all,
 * except an uncertain one confirmed empty (see confirmEmpty). A Worker whose upload
 * answer was lost is this record's own only when its live version carries the recorded
 * pending fingerprint and annotation (checkWorkerIdentity), as a deploy retry would adopt it.
 * R2 object purges additionally require the saved creation timestamp and recheck it before
 * the purge and bucket delete. `expectedResources` ({kind: [name]}) names resources a native
 * adapter's own record expects: one present but absent from this state file refuses
 * (`unrecorded-resource`); a name grants no deletion authority. */
export async function ownerRemove({api: provider, target, statePath, clock, sleep, signal, dryRun = false, expectedResources = {}, onProgress = () => {}}) {
  const api = withSettledLists(withScopeHints(provider),{signal});
  assert(target?.accountId === api.accountId, 'owner-account-mismatch');
  return withStateLock(statePath, async () => {
    const state = await readOwnerState(statePath, target);
    const remaining = new Set([...(state.owned.worker ? [`worker:${target.worker}`] : []), ...KINDS.flatMap(kind => Object.keys(state.owned[kind]).map(name => `${kind}:${name}`))]);
    const removed = [], failed = [];
    try {
      const save = async () => { if (!dryRun) await writeOwnerState(statePath, state); };
      if (await settlePendingSecret(api, target.worker, state, {preflight:true})) await save();
      const owned = KINDS.flatMap(kind => Object.entries(state.owned[kind]).map(([name, entry]) => ({kind, name, entry})));
      // Preflight: provider reads only. Adopting a verified pending upload writes its ids to the record.
      let workerIdentity = null;
      if (await workerSettings(api, target.worker) !== null) {
        if (!state.owned.worker) throw refuse('resource-name-collision', 'worker', target.worker);
        const live = await checkWorkerIdentity(api, target.worker, state, save);
        workerIdentity = deploymentIdentity(live);
      } else remaining.delete(`worker:${target.worker}`);
      if (state.pendingSecret) throw unsettledSecret(state);
      const listed = new Set(), doomed = [];
      const inventory = kind => listRemovalResources(api, kind, state.owned[kind], receiptBindings(state, kind));
      for (const kind of KINDS) {
        const expected = expectedResources[kind] ?? [];
        if (!owned.some(item => item.kind === kind) && !expected.length && !receiptBindings(state, kind).length) continue;
        const rows = await inventory(kind);
        listed.add(kind);
        // A missing creation record never proves the resource is absent or ours.
        for (const name of expected) if (!state.owned[kind][name] && findResource(rows, kind, name)) throw refuse('unrecorded-resource', kind, name);
        for (const {name, entry} of owned.filter(item => item.kind === kind)) {
          const row = recordedRow(rows, kind, name, entry);
          if (!row) { remaining.delete(`${kind}:${name}`); continue; }
          if (kind === 'r2') requireBucketIdentity(name, entry);
          const liveName = row[resourceKinds[kind].key];
          if (entry.status === 'pending') {
            if (liveName !== name) throw refuse('uncertain-resource-create', kind, name);
            await confirmEmpty(api, target.worker, kind, name, resourceId(kind, row), dryRun, signal);
          } else checkResourceIdentity(kind, name, row, entry);
          if (kind === 'r2' && entry.status === 'created' && entry.id) await checkBucket(api, name, entry);
          doomed.push({kind, name, liveName, entry, id:resourceId(kind, row)});
        }
      }
      const recordedNamespaces = state.receipt?.durableObjects;
      const namespaces = await removalNamespaces(api, target.worker, recordedNamespaces);
      if (dryRun) return {resources:await removalResources(api, target.worker, Boolean(workerIdentity), namespaces, doomed)};
      if (!state.owned.worker && !owned.length && !state.receipt) throw new Error('nothing-to-remove');
      // Keep the observed ID through readback and retries, even if a pending
      // resource is renamed. The pending status still requires proof of emptiness.
      const pending = doomed.filter(item => item.entry.status === 'pending' && item.entry.id === undefined);
      if (pending.length) {
        for (const {entry, id} of pending) entry.id = id;
        await save();
      }
      const worker = workerIdentity ? target.worker : null;
      let preparationFailed = false;
      const checkIdentity = async ({signal: checkSignal = signal, retryingDelete = false} = {}) => {
        try { await recheckWorker(api, worker, workerIdentity, checkSignal); }
        catch (error) {
          // An earlier DELETE can have succeeded despite a lost acknowledgement.
          // Let independent readback prove absence before removing any data.
          const missing = error.status === 404 || error.message === 'owned-resource-missing';
          if (missing && retryingDelete) throw error;
          preparationFailed = true;
          if (missing) throw refuse('owned-resource-replaced', 'worker', worker);
          throw error;
        }
      };
      const releaseConsumers = async () => {
        preparationFailed = true;
        for (const queue of doomed.filter(item => item.kind === 'queues')) {
          for (const consumer of await queueConsumers(api, queue)) {
            if (worker) await checkIdentity();
            await api.request(`/queues/${queue.id}/consumers/${consumer.consumer_id}`, {method:'DELETE'});
          }
        }
        preparationFailed = false;
      };
      let workerGone = true;
      if (worker) {
        onProgress(`Removing Worker ${worker}`);
        try { await deleteWorker({api, worker, signal, clock, sleep, checkIdentity, releaseConsumers}); }
        catch (error) {
          if (preparationFailed) throw error;
          failed.push({resource:`worker:${worker}`, code:error.message, error});
          // Keep a surviving Worker's data. An applied delete with a failed
          // acknowledgement may proceed only after a successful absence read.
          workerGone = false;
          try { workerGone = await workerSettings(api, worker) === null; } catch { /* Final readback below retains unverified resources. */ }
        }
      } else await releaseConsumers();
      for (const item of workerGone ? doomed : []) {
        onProgress(item.kind === 'r2' ? `Purging and removing ${item.kind}:${item.name}` : `Removing ${item.kind}:${item.name}`);
        try {
          if (item.kind === 'r2') await removeOwnedBucket(api, item, {signal});
          else {
            await removeById(api, target.worker, item, signal);
            if (item.kind === 'queues') await waitForQueueRemoval(api,item,{clock,sleep,signal});
          }
        }
        catch (error) { failed.push({resource:`${item.kind}:${item.name}`, code:error.message, error}); }
      }
      // Preflight absence is not final evidence. A failed final list leaves
      // every entry it was meant to verify in the retry record.
      for (const {kind, name} of owned) remaining.add(`${kind}:${name}`);
      if (state.owned.worker) remaining.add(`worker:${target.worker}`);
      let readFailure;
      const readback = async read => { try { await read(); } catch (error) { readFailure ??= error; } };
      await readback(async () => {
        if (await workerSettings(api, target.worker) !== null) remaining.add(`worker:${target.worker}`);
        else remaining.delete(`worker:${target.worker}`);
      });
      let namespacesKnown = false;
      await readback(async () => {
        const surviving = await removalNamespaces(api, target.worker, [...(recordedNamespaces ?? []), ...namespaces]);
        for (const row of surviving) remaining.add(`durable-object:${row.class}`);
        namespacesKnown = true;
      });
      // Missing namespace readback cannot establish that the Worker's data is gone.
      if (!namespacesKnown && state.owned.worker) remaining.add(`worker:${target.worker}`);
      for (const kind of listed) {
        await readback(async () => {
          const rows = await inventory(kind);
          for (const {name, entry} of owned.filter(item => item.kind === kind)) {
            if (recordedRow(rows, kind, name, entry)) remaining.add(`${kind}:${name}`);
            else remaining.delete(`${kind}:${name}`);
          }
        });
      }
      // A failed response can follow an applied delete or an ancillary cleanup
      // refusal. Only the independent readback decides what was removed.
      for (const resource of [ ...(worker ? [`worker:${worker}`] : []), ...doomed.map(({kind,name}) => `${kind}:${name}`) ]) {
        if (!remaining.has(resource)) removed.push(resource);
      }
      if (remaining.size || readFailure) {
        // Keep the complete receipt until every independent absence check passes.
        if (readFailure) throw readFailure;
        const workerFailure = failed.find(item => item.resource === `worker:${target.worker}` && remaining.has(item.resource));
        if (workerFailure) throw workerFailure.error;
        throw recordDeployFailure(new Error(`Removed ${removed.join(', ') || 'nothing'}; ${remaining.size} resources remain (${[...remaining].join(', ')}). Run the same removal command again after correcting the cause.`), {code:'remove-incomplete',step:'remove'});
      }
      await rm(statePath, {force:true});
      return {worker:target.worker, removed, remaining:[]};
    } catch (error) {
      if (error.resource) remaining.add(error.resource);
      error.remaining = [...remaining];
      error.failed = failed.filter(item => remaining.has(item.resource));
      error.removed = removed.filter(resource => !remaining.has(resource));
      throw error;
    }
  }, {reclaimStale:!dryRun});
}

// Queue deletion and its account listing can settle separately. Finish the
// readback within this removal invocation, without replaying the DELETE.
async function waitForQueueRemoval(api, item, {clock = () => performance.now(), sleep, signal}) {
  const start = clock();
  for (;;) {
    if (!(await resourceKinds.queues.list(api)).some(row => row.queue_id === item.id)) return;
    if (clock() - start >= 60000) {
      const error = new Error('queue-removal-not-confirmed');
      error.providerCall = {operation:'GET /queues',reason:'Cloudflare still lists the deleted queue after 60 seconds'};
      throw error;
    }
    await pause(500,signal,sleep);
  }
}
