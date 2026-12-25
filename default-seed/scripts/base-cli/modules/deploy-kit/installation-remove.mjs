import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { regularBytes } from './artifact.mjs';
import { ownerRemove } from './owner-remove.mjs';
import { KINDS, STATE_KIND, checkResourceIdentity, checkWorkerIdentity, readOwnerState, withScopeHints, withSettledLists, workerSettings } from './owner.mjs';
import { checkPublicWorker } from './public-worker.mjs';
import { r2ObjectPages } from './r2-objects.mjs';
import { requireBucketIdentity } from './r2-remove.mjs';
import { findResource, resourceKinds } from './resources.mjs';
import { assert, resourceName } from './validation.mjs';

/* One installation can hold more than one Worker record. A seed's own uploader keeps each further Worker in a record of
 * its own beside the app's, `.rer/deploy/<environment>.<label>.json` (Lamp's public page: `production.page.json`). Such a
 * Worker binds the app's Durable Objects, queue and bucket, so it has to go before them. A record is known by its content,
 * never by its label or the seed: only the kit's own ownership records count. */
async function companionRecords({root, target, statePath}) {
  const folder = join(root, '.rer', 'deploy');
  let names;
  try { names = await readdir(folder); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const own = new RegExp(`^${target.environment}(\\.[a-z0-9-]+)?\\.json$`);
  const records = [];
  for (const name of names.filter(name => own.test(name)).sort()) {
    const path = join(folder, name);
    if (resolve(path) === resolve(statePath)) continue;
    let record;
    // An unreadable file here may be the only record of a Worker: refuse before anything is removed.
    try { record = JSON.parse(await regularBytes(path, 4 * 1024 * 1024)); }
    catch { throw Object.assign(new Error('invalid-owner-state'), {resource:`record:${name}`}); }
    if (record?.kind !== STATE_KIND || record.worker === target.worker) continue;
    assert(resourceName(record.worker), 'invalid-owner-state');
    const recorded = {...target, worker:record.worker};
    // The same account, project and environment as the app's record, or the read refuses.
    records.push({path, target:recorded, state:await readOwnerState(path, recorded)});
  }
  return records;
}

const recordedNames = (target, state) => [
  ...(state.owned.publicWorker ? [`worker:${state.owned.publicWorker.name}`] : []),
  ...(state.owned.worker ? [`worker:${target.worker}`] : []),
  ...KINDS.flatMap(kind => Object.keys(state.owned[kind]).map(name => `${kind}:${name}`)),
];

// A plan says how many files a bucket holds; past this many it says there are more.
const OBJECT_COUNT_LIMIT = 10_000;

const absent = error => { if (error.status === 404) return null; throw error; };

/** What removeInstallation would delete, from the same records. Nothing is deleted or written, the records included.
 * Without an `api` it lists the records alone (`providerChecked:false`). With one, each Worker, database, bucket, KV
 * namespace and queue is read at the provider: `gone` is already deleted there, and `unowned` is the code removal
 * refuses it with, because the record does not prove it is the one rer created. `unconfirmed` is a create whose answer was
 * lost: removal takes such a database or KV namespace only once it is proven empty. */
export async function removalPlan({api: provider, target, statePath, root, signal}) {
  const api = provider && withSettledLists(withScopeHints(provider),{signal});
  const records = [...await companionRecords({root, target, statePath}), {target, state:await readOwnerState(statePath, target)}];
  const plan = {environment:target.environment, worker:target.worker, providerChecked:Boolean(api), origin:records.at(-1).state.receipt?.origin ?? null, workers:[], ...Object.fromEntries(KINDS.map(kind => [kind, []]))};
  // The code an ownership check refuses with; any other failure is the plan's own.
  const unowned = async check => {
    try { await check(); return {}; }
    catch (error) { if (!error.resource) throw error; return {unowned:error.message}; }
  };
  const rows = {};
  let namespaces;
  const list = kind => rows[kind] ??= resourceKinds[kind].list(api);
  for (const {target: {worker}, state} of records) {
    const page = state.owned.publicWorker;
    // The checks can adopt a pending upload into the state they are given: a plan keeps that to itself.
    const unsaved = async () => {};
    if (page) plan.workers.push({name:page.name, ...(!api ? {} : await workerSettings(api, page.name) === null ? {gone:true} : await unowned(() => checkPublicWorker(api, page.name, state, unsaved, {removing:true})))});
    const classes = !api || !state.owned.worker ? [] : (namespaces ??= await api.list('/workers/durable_objects/namespaces')).filter(row => row.script === worker).map(row => row.class);
    if (state.owned.worker) plan.workers.push({name:worker, ...(classes.length ? {durableObjects:classes} : {}), ...(!api ? {} : await workerSettings(api, worker) === null ? {gone:true} : await unowned(() => checkWorkerIdentity(api, worker, state, unsaved)))});
    for (const kind of KINDS) for (const [name, entry] of Object.entries(state.owned[kind])) {
      const item = {name, ...(entry.status === 'created' ? {} : {unconfirmed:true})};
      plan[kind].push(item);
      if (!api) continue;
      // A confirmed database is read by its id, so a listing that runs behind never calls it gone.
      const row = kind === 'd1' && entry.id ? await api.request(`/d1/database/${entry.id}`, {signal}).catch(absent)
        : kind === 'r2' ? await api.request(`/r2/buckets/${name}`, {signal}).catch(absent)
        : findResource(await list(kind), kind, name);
      if (!row) { item.gone = true; continue; }
      if (kind === 'r2') Object.assign(item, await unowned(() => { requireBucketIdentity(name, entry); checkResourceIdentity(kind, name, row, entry); }));
      else if (entry.status === 'created' || kind === 'queues') Object.assign(item, await unowned(() => checkResourceIdentity(kind, name, row, entry)));
      if (kind === 'd1') Object.assign(item, {id:row.uuid, ...(Number.isSafeInteger(row.file_size) ? {bytes:row.file_size} : {})});
      if (kind === 'r2') {
        item.files = 0;
        for await (const page of r2ObjectPages(api, name, {signal})) {
          item.files += page.length;
          if (item.files >= OBJECT_COUNT_LIMIT) { item.more = true; break; }
        }
      }
    }
  }
  return plan;
}

/** `rer deploy --remove`: every Worker and resource this environment's records hold, companion Workers first. Each record is
 * removed and read back by ownerRemove, and its file goes only when nothing of it remains, so the same command run again
 * continues from what is left. A companion that cannot be removed keeps the app and its data. */
export async function removeInstallation({api, target, statePath, root, ...options}) {
  const companions = await companionRecords({root, target, statePath});
  const removed = [];
  for (const [index, companion] of companions.entries()) {
    try { removed.push(...(await ownerRemove({api, target:companion.target, statePath:companion.path, ...options})).removed); }
    catch (error) {
      const untouched = [...companions.slice(index + 1), {target, state:await readOwnerState(statePath, target)}];
      error.remaining = [...new Set([...(error.remaining ?? []), ...untouched.flatMap(item => recordedNames(item.target, item.state))])];
      error.removed = [...removed, ...(error.removed ?? [])];
      throw error;
    }
  }
  try {
    const result = await ownerRemove({api, target, statePath, ...options});
    return {...result, removed:[...removed, ...result.removed]};
  } catch (error) {
    // The app's record was finished earlier and a companion Worker was all that was left.
    if (removed.length && error.message === 'nothing-to-remove') return {worker:target.worker, removed, remaining:[]};
    error.removed = [...removed, ...(error.removed ?? [])];
    throw error;
  }
}
