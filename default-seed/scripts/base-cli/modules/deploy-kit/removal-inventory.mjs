import { assert, hexId, uuid } from './validation.mjs';
import { resourceKinds, findResource } from './resources.mjs';
import { resourceId, refuse } from './owner.mjs';
import { workerSchedules } from './teardown.mjs';

const named = value => typeof value === 'string' && value.trim().length > 0;
const validId = {d1:uuid, kv:hexId, queues:hexId};

export async function listRemovalResources(api, kind, ownership, bindings) {
  const rows = await resourceKinds[kind].list(api);
  const key = resourceKinds[kind].key;
  for (const row of rows) {
    assert(named(row?.[key]) && (kind === 'r2' || validId[kind](resourceId(kind, row))), `invalid-${kind}-identity`);
  }
  if (bindings.length) checkReceiptBindings(rows, kind, bindings, ownership);
  return rows;
}

export function recordedRow(rows, kind, name, entry) {
  assert(named(name), `invalid-${kind}-identity`);
  // A bucket's name and creation time together identify it. A pending create
  // without a provider ID has only its derived name for the emptiness check.
  if (kind === 'r2' || entry.status === 'pending' && entry.id === undefined) return findResource(rows, kind, name);
  assert(validId[kind](entry.id), `invalid-${kind}-identity`);
  const row = rows.find(row => resourceId(kind, row).toLowerCase() === entry.id.toLowerCase());
  if (!row && findResource(rows, kind, name)) throw refuse('owned-resource-replaced', kind, name);
  return row;
}

// A previous partial removal may have pruned the ownership map while keeping
// the deployment receipt. Its listed IDs still require absence proof, but a
// binding in that receipt alone grants no authority to delete anything.
export function receiptBindings(state, kind) {
  if (kind === 'r2') return []; // R2 bindings contain names only.
  const bindings = state.receipt?.resources?.[kind];
  if (bindings === undefined) return [];
  assert(Array.isArray(bindings) && bindings.every(row => named(row?.name) && validId[kind](row.id)), `invalid-${kind}-identity`);
  return bindings;
}

function checkReceiptBindings(rows, kind, bindings, ownership) {
  const ownedIds = new Set(Object.values(ownership).filter(entry => validId[kind](entry.id)).map(entry => entry.id.toLowerCase()));
  for (const {name, id} of bindings) {
    if (ownedIds.has(id.toLowerCase())) continue;
    const live = rows.find(row => resourceId(kind, row).toLowerCase() === id.toLowerCase());
    const entry = ownership[name];
    if (entry?.status === 'pending' && entry.id === undefined) {
      if (findResource(rows, kind, name) !== live) throw refuse('owned-resource-replaced', kind, name);
    } else if (live) throw refuse('unrecorded-resource', kind, name);
  }
}

export async function queueConsumers(api, queue) {
  const consumers = await api.list(`/queues/${queue.id}/consumers`, {pagination:'single'});
  assert(consumers.every(row => hexId(row?.consumer_id)), 'invalid-consumer-id');
  return consumers;
}

export async function removalNamespaces(api, worker, recorded = []) {
  assert(Array.isArray(recorded), 'invalid-durable-object-identity');
  const ids = new Set(recorded.map(row => {
    assert(hexId(row?.id), 'invalid-durable-object-identity');
    return row.id.toLowerCase();
  }));
  const rows = await api.list('/workers/durable_objects/namespaces');
  return rows.filter(row => {
    assert(hexId(row?.id) && named(row.script), 'invalid-durable-object-identity');
    if (row.script !== worker && !ids.has(row.id.toLowerCase())) return false;
    assert(named(row.class), 'invalid-durable-object-identity');
    // A recorded namespace assigned to another script cannot be removed with this Worker.
    if (row.script !== worker) throw refuse('owned-resource-replaced', 'durable-object', row.class);
    return true;
  });
}

export async function removalResources(api, worker, workerPresent, namespaces, doomed) {
  const resources = [];
  if (workerPresent) {
    resources.push({kind:'worker', name:worker});
    for (const {cron} of await workerSchedules(api, worker)) resources.push({kind:'cron', name:cron});
  }
  for (const row of namespaces) {
    resources.push({kind:'durable-object', name:row.class, id:row.id, ...(!workerPresent ? {status:'residual'} : {})});
  }
  for (const {kind, liveName:name, id, entry} of doomed) {
    resources.push({kind, name, ...(kind === 'r2' ? {} : {id}), ...(entry.status === 'pending' ? {status:'pending-create'} : {})});
    if (kind === 'queues') {
      for (const consumer of await queueConsumers(api, {id}))
        resources.push({kind:'queue-consumer', name, id:consumer.consumer_id});
    }
  }
  return resources;
}
