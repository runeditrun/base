import { pause } from './cancellation.mjs';
import { rm } from 'node:fs/promises';
import { assert } from './validation.mjs';
import { resourceKinds } from './resources.mjs';
import { recordDeployFailure } from './diagnostics.mjs';
import { listRemovalResources, recordedRow, receiptBindings, queueConsumers, removalNamespaces, removalResources } from './removal-inventory.mjs';
import { KINDS, readOwnerState, withStateLock, withScopeHints, withSettledLists, workerSettings, checkWorkerIdentity, resourceId, checkResourceIdentity, refuse, settlePendingSecret, unsettledSecret } from './owner.mjs';

const resourcePath = {
  d1:'/d1/database',
  kv:'/storage/kv/namespaces',
  queues:'/queues',
};

// Owner consent covers a confirmed immutable resource ID. The Worker and R2
// deletion endpoints address reusable names and cannot enforce the receipt's
// deployment/version or bucket creation identity at the time of deletion.
export async function ownerRemove({api: provider, target, statePath, clock, sleep, signal, dryRun = false, expectedResources = {}, onProgress = () => {}}) {
  const api = withSettledLists(withScopeHints(provider),{signal});
  assert(target?.accountId === api.accountId, 'owner-account-mismatch');
  return withStateLock(statePath, async () => {
    const state = await readOwnerState(statePath, target);
    const remaining = new Set([...(state.owned.worker ? [`worker:${target.worker}`] : []), ...KINDS.flatMap(kind => Object.keys(state.owned[kind]).map(name => `${kind}:${name}`))]);
    const removed = [], failed = [];
    try {
      // Settle and verify against an in-memory copy. A refusal or incomplete
      // readback must leave the complete on-disk receipt available for retry.
      await settlePendingSecret(api, target.worker, state, {preflight:true});
      const owned = KINDS.flatMap(kind => Object.entries(state.owned[kind]).map(([name, entry]) => ({kind, name, entry})));
      const workerPresent = await workerSettings(api, target.worker) !== null;
      if (workerPresent) {
        if (!state.owned.worker) throw refuse('resource-name-collision', 'worker', target.worker);
        await checkWorkerIdentity(api, target.worker, state, () => {});
      } else remaining.delete(`worker:${target.worker}`);
      if (state.pendingSecret) throw unsettledSecret(state);
      const listed = new Set(), present = [];
      const inventory = kind => listRemovalResources(api, kind, state.owned[kind], receiptBindings(state, kind), expectedResources[kind]);
      for (const kind of KINDS) {
        const expected = expectedResources[kind] ?? [];
        if (!owned.some(item => item.kind === kind) && !expected.length && !receiptBindings(state, kind).length) continue;
        const rows = await inventory(kind);
        listed.add(kind);
        for (const {name, entry} of owned.filter(item => item.kind === kind)) {
          const row = recordedRow(rows, kind, name, entry);
          if (!row) { remaining.delete(`${kind}:${name}`); continue; }
          if (entry.status === 'pending') throw refuse('uncertain-resource-unverifiable', kind, name);
          if (kind === 'r2' && !entry.id) throw refuse('uncertain-resource-create', kind, name);
          checkResourceIdentity(kind, name, row, entry);
          const id = resourceId(kind, row);
          const consumers = kind === 'queues' ? await queueConsumers(api, {id}) : [];
          present.push({kind, name, liveName:row[resourceKinds[kind].key], id, consumers});
        }
      }
      const recordedNamespaces = state.receipt?.durableObjects;
      const namespaces = await removalNamespaces(api, target.worker, recordedNamespaces);
      if (dryRun) return {resources:await removalResources(api, target.worker, workerPresent, namespaces, present)};
      if (!state.owned.worker && !owned.length && !state.receipt) throw new Error('nothing-to-remove');
      if (workerPresent) throw refuse('unconditional-removal-unsupported', 'worker', target.worker);
      if (namespaces.length) throw refuse('residual-namespace', 'durable-object', namespaces[0].class);
      const bucket = present.find(item => item.kind === 'r2');
      if (bucket) throw refuse('unconditional-removal-unsupported', 'r2', bucket.name);

      // All consumer lists are complete before the first detach. The provider
      // addresses both the queue and the inventoried attachment by ID.
      for (const {id, consumers} of present) {
        for (const {consumer_id} of consumers) {
          await api.request(`/queues/${id}/consumers/${consumer_id}`, {method:'DELETE', signal});
        }
      }
      for (const item of present) {
        onProgress(`Removing ${item.kind}:${item.name}`);
        try {
          await api.request(`${resourcePath[item.kind]}/${item.id}`, {method:'DELETE', signal});
          if (item.kind === 'queues') await waitForQueueRemoval(api,item,{clock,sleep,signal});
        } catch (error) { failed.push({resource:`${item.kind}:${item.name}`, code:error.message, error}); }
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
      for (const resource of present.map(({kind,name}) => `${kind}:${name}`)) {
        if (!remaining.has(resource)) removed.push(resource);
      }
      if (remaining.size || readFailure) {
        // Keep the complete receipt until every independent absence check passes.
        if (readFailure) throw readFailure;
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
