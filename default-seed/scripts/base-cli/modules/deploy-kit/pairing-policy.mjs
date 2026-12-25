import { activeWorker } from './worker.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { boundDatabases } from './owner-signin.mjs';
import { pairedBindings } from './pairing-inputs.mjs';
import { assertSettledReceipt, checkWorkerIdentity, readOwnerState, refuse, sameDeployment, withScopeHints, withSettledLists, withStateLock, workerSettings, writeOwnerState } from './owner.mjs';

// The agent policy a Business signed stays in the tool's own database when its trust leaves the Worker. A tool that still
// reads it there keeps acting on it, and refuses its owner's own agents once its short life is over. So `rer deploy
// --unpair` ends it too, whether this run or an earlier one took the trust off.

const identity = ['iss','sub','business','seq','iat'];
const stored = `SELECT ${identity.map(name => `json_extract(envelope,'$.${name}') AS ${name}`).join(', ')} FROM agent_door_state WHERE id=1 AND envelope IS NOT NULL`;
const exact = value => value === null ? 'NULL' : typeof value === 'number' ? String(value) : literal(String(value));
const first = async (api, id, sql) => (await query(api, id, sql))[0].results[0];

/** No Worker of this installation trusts a Business, read again right before the policy goes: a tool paired anew
 * meanwhile, or whose page Worker still holds the trust, keeps what it stored. */
async function assertUnpaired(api, worker, state, live) {
  const serving = await activeWorker(api, worker);
  if (!serving || !sameDeployment(serving, live)) throw refuse('owned-resource-replaced','worker',worker);
  const page = state.owned.publicWorker?.name;
  for (const [name, rows] of [[worker, [...serving.settings.bindings, ...serving.version.resources.bindings]], ...(page ? [[page, (await workerSettings(api, page))?.bindings ?? []]] : [])])
    if (rows.some(row => pairedBindings.includes(row.name))) throw refuse('still-paired','worker',name);
}

/** End the stored policy of the Business this unpaired tool had. Only the row that was read is cleared, so one that
 * another Business stored since is never touched. The door's trigger closes what waited on that Business's authority. The
 * tool's own policy, its pause, agent keys made in it, requests of those agents and all records stay. */
async function endStoredPolicy(api, worker, state, live) {
  let door = false, ended;
  for (const {id} of boundDatabases(state, live)) {
    const held = new Set((await query(api, id, "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('agent_door_state','agent_door_approvals')"))[0].results.map(row => row.name));
    if (!held.has('agent_door_state')) continue;
    door = true;
    for (let tries = 0, failure; ; tries++) {
      const policy = await first(api, id, stored);
      if (!policy) break;
      // An instance still running with the old trust can store one more renewal, and an answer can be lost: read, then try again.
      if (tries === 3) throw failure ?? new Error('stored-policy-remains');
      await assertUnpaired(api, worker, state, live);
      const waiting = held.has('agent_door_approvals') ? (await first(api, id, "SELECT count(*) AS n FROM agent_door_approvals WHERE state='pending' AND json_extract(saved,'$.businessAuthority') IS NOT NULL")).n : 0;
      ended ??= {business:policy.business, waiting};
      failure = undefined;
      await query(api, id, `UPDATE agent_door_state SET envelope=NULL WHERE id=1 AND ${identity.map(name => `json_extract(envelope,'$.${name}') IS ${exact(policy[name])}`).join(' AND ')}`)
        .catch(error => { failure = error; });
    }
  }
  return {door, ...(ended ? {ended} : {})};
}

/** The last step of `rer deploy --unpair`, under the record's lock and only for the Worker this record deployed. */
export async function ownerEndPolicy({api: provider, target, statePath, settle = {}}) {
  const api = withSettledLists(withScopeHints(provider), settle);
  return withStateLock(statePath, async () => {
    const state = await readOwnerState(statePath, target);
    assertSettledReceipt(state);
    const live = await checkWorkerIdentity(api, target.worker, state, () => writeOwnerState(statePath, state));
    return {origin:state.receipt.origin ?? target.origin, ...await endStoredPolicy(api, target.worker, state, live)};
  });
}
