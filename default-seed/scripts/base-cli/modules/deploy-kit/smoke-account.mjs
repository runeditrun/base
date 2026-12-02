import { randomUUID } from 'node:crypto';
import { assert } from './validation.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { withScopeHints, withSettledLists, withStateLock } from './owner.mjs';
import { deployedAuth } from './owner-signin.mjs';

// `rer smoke` signs in as its own account, smoke@rer.invalid ("rer smoke"): an admin,
// because a core job writes records, and active only while a smoke runs. Each change rer
// makes to it is a line in the owner's auth audit, actor "rer smoke", value "<id> v<version>".
// rer reopens it only when the account is exactly as its own last line left it, so an
// owner who deactivates it or changes its role keeps that choice.
export const SMOKE_AS = 'smoke';
export const SMOKE_EMAIL = 'smoke@rer.invalid';
const ACTOR = 'rer smoke', RUNNING_MS = 30 * 60 * 1000;
const fail = (code, details) => Object.assign(new Error(code), details);

const find = async rows => (await rows(`SELECT id,email,role,status,version FROM oa_operators WHERE email=${literal(SMOKE_EMAIL)}`))[0];
const record = (rows, action, person, now) => rows(`INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) VALUES(${literal(randomUUID())},${literal(ACTOR)},${literal(`operator:rer-smoke-${action}`)},${literal(`${person.id} v${Number(person.version)}`)},${now})`);
// The newest line by insertion order: callers' clocks can disagree, the audit table's rowid cannot.
async function lastLine(rows, person) {
 const [row] = await rows(`SELECT action,value,created_at FROM oa_auth_audit WHERE actor_id=${literal(ACTOR)} AND action LIKE 'operator:rer-smoke-%' AND value LIKE ${literal(`${person.id} v%`)} ORDER BY rowid DESC LIMIT 1`);
 return row && { action: row.action.slice('operator:rer-smoke-'.length), version: Number(row.value.slice(person.id.length + 2)), at: Number(row.created_at) };
}

/** Make the account active for one run. `owned` is the SQL guard that an owner has claimed the
 * install. Returns { person, created, reopened, wasActive }. */
export async function openSmokeAccount({ rows, owned, clock }) {
 if (!(await rows("SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='oa_auth_audit'")).length) throw fail('smoke-account-unaudited');
 let person = await find(rows);
 if (!person) {
  const id = randomUUID(), now = clock();
  const [row] = await rows(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at) SELECT ${literal(id)},${literal(SMOKE_EMAIL)},'rer smoke','admin','active',${now} WHERE ${owned}
   ON CONFLICT(email) DO NOTHING RETURNING id`);
  if (row?.id !== id) throw fail('smoke-account-changed', { email: SMOKE_EMAIL });
  person = await afterOpening(rows, clock, async () => { const added = await find(rows); await record(rows, 'added', added, now); return added; });
  return { person, created: true, reopened: false, wasActive: false };
 }
 const last = await lastLine(rows, person);
 // Someone else's change (a role, an invitation, a deactivation or reactivation) is the owner's to keep.
 if (person.role !== 'admin' || person.status === 'invited') throw fail('smoke-account-changed', { email: SMOKE_EMAIL });
 if (person.status === 'active') {
  if (last && last.action !== 'closed' && Math.abs(clock() - last.at) < RUNNING_MS) throw fail('smoke-running', { since: last.at });
  // Left active by a run that did not finish, or reactivated by an owner: this run takes it over,
  // says so in the audit (so a concurrent run sees it running), and closes it.
  await afterOpening(rows, clock, () => record(rows, 'adopted', person, clock()));
  return { person, created: false, reopened: false, wasActive: true };
 }
 // Inactive: reopened only exactly as rer's own last close left it, never after an owner's deactivation.
 if (last?.action !== 'closed' || last.version !== Number(person.version)) throw fail('smoke-account-changed', { email: SMOKE_EMAIL });
 const now = clock();
 const [row] = await rows(`UPDATE oa_operators SET status='active',version=version+1 WHERE id=${literal(person.id)} AND version=${Number(person.version)} AND status='inactive' AND role='admin' AND ${owned} RETURNING id`);
 if (!row) {
  // The guarded change lost a race: another run reopened it first, or someone changed it meanwhile.
  const now2 = await find(rows);
  throw now2?.status === 'active' && now2.role === 'admin' ? fail('smoke-running', { since: now }) : fail('smoke-account-changed', { email: SMOKE_EMAIL });
 }
 person = await afterOpening(rows, clock, async () => { const opened = await find(rows); await record(rows, 'opened', opened, now); return opened; });
 return { person, created: false, reopened: true, wasActive: false };
}

// The account is active from here: if recording it fails, it is closed again, and the error
// says whether that close was confirmed.
async function afterOpening(rows, clock, step) {
 try { return await step(); }
 catch (error) {
  error.smokeClosed = await shutSmokeAccount({ rows, clock }).then(result => result.closed, () => false);
  throw error;
 }
}

/** Set the account inactive with a new version, and revoke its sessions and unused links.
 * Only a change this call makes is recorded as rer's. Returns { closed, note }. */
export async function shutSmokeAccount({ rows, clock }) {
 const person = await find(rows);
 if (!person) return { closed: true, note: 'there is no smoke account' };
 if (person.role === 'owner') return { closed: false, note: 'someone made the smoke account an owner; rer leaves it as it is' };
 const now = clock();
 const [changed] = await rows(`UPDATE oa_operators SET status='inactive',version=version+1 WHERE id=${literal(person.id)} AND role!='owner' AND status='active' RETURNING id`);
 await rows(`UPDATE oa_sessions SET revoked_at=${now} WHERE operator_id=${literal(person.id)} AND revoked_at IS NULL`);
 await rows(`UPDATE oa_tokens SET revoked_at=${now} WHERE operator_id=${literal(person.id)} AND consumed_at IS NULL AND revoked_at IS NULL`);
 const after = await find(rows);
 if (after?.status !== 'inactive') return { closed: false, note: `the account is ${after?.status ?? 'gone'}` };
 if (changed) {
  // The account is closed either way; a refused audit line only means rer cannot reopen it later.
  try { await record(rows, 'closed', after, now); }
  catch { return { closed: true, note: 'the account is inactive again, its sessions and unused links revoked; rer could not record that in the audit, so an owner reactivates it before smoke can reopen it' }; }
 }
 return { closed: true, note: 'the account is inactive again, its sessions and unused links revoked' };
}

/** After a smoke, on its own: rer's smoke account goes inactive (shutSmokeAccount). */
export async function closeSmokeAccount({ api: provider, target, statePath, clock = Date.now, settle = {}, notice }) {
 const api = withSettledLists(withScopeHints(provider), settle);
 assert(target?.accountId === api.accountId, 'owner-account-mismatch');
 return withStateLock(statePath, async () => {
  const { database } = await deployedAuth({ api, target, statePath, notice, table: 'oa_tokens', unsupported: 'member-signin-unsupported', ambiguous: 'member-signin-ambiguous' });
  return shutSmokeAccount({ rows: async sql => (await query(api, database, sql))[0].results, clock });
 });
}
