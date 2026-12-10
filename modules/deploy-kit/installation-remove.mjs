import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { regularBytes } from './artifact.mjs';
import { ownerRemove } from './owner-remove.mjs';
import { KINDS, STATE_KIND, readOwnerState } from './owner.mjs';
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

/** `rer deploy --remove`: every Worker and resource this environment's records hold, companion Workers first. Each record is
 * removed and read back by ownerRemove, and its file goes only when nothing of it remains, so the same command run again
 * continues from what is left. A companion that cannot be removed keeps the app and its data. */
export async function removeInstallation({api, target, statePath, root, ...options}) {
  const companions = await companionRecords({root, target, statePath});
  const removed = [];
  for (const [index, companion] of companions.entries()) {
    try { removed.push(...(await ownerRemove({api, target:companion.target, statePath:companion.path, ...options})).removed); }
    catch (error) {
      // A record that holds nothing, whose Worker is absent, is finished work.
      if (error.message === 'nothing-to-remove') continue;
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
