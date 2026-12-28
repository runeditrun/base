import { randomBytes, randomUUID } from 'node:crypto';
import { assert } from './validation.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { assertSettledReceipt, checkWorkerIdentity, readOwnerState, withScopeHints, withSettledLists, withStateLock, writeOwnerState } from './owner.mjs';
import { OWNER_SIGNIN_PATH, OWNER_SIGNIN_SECONDS, ownerSigninDigest } from '../operator-auth/owner-signin-grant.mjs';

const activeOwner = `FROM oa_operators o LEFT JOIN oa_bootstrap b ON b.claim_id=o.id WHERE o.role='owner' AND o.status='active'
    ORDER BY b.claim_id IS NULL, o.created_at, o.id LIMIT 1`;

// The currently claimed mailbox can change after bootstrap. Read only from the
// recorded Worker's auth database; never mint a sign-in grant for preflight.
export function boundDatabases(state, live, planned) {
  const held = new Set(Object.values(state.owned.d1).filter(row => row.status === 'created').map(row => row.id));
  const configured = state.receipt?.config;
  return (live?.version?.resources?.bindings ?? []).filter(row => row.type === 'd1' && held.has(row.id) &&
    (!planned || planned.some(binding => binding.binding === row.name && state.owned.d1[binding.name]?.id === row.id)) &&
    live.settings?.bindings?.some(binding => binding.type === 'd1' && binding.name === row.name && binding.id === row.id) &&
    (!configured || configured.d1_databases?.some(binding => binding.binding === row.name && binding.database_id === row.id))
  );
}

// Status belongs to the serving Worker. Identify its linked database before
// trusting that status for a different plan. Read no private registration data.
export async function retainsSsoDatabase(api, state, live, planned, issuer) {
  const bound = boundDatabases(state, live);
  const version = live.version.resources.bindings.filter(row => row.type === 'd1');
  const settings = live.settings.bindings.filter(row => row.type === 'd1');
  if (!bound.length || bound.length !== version.length || bound.length !== settings.length) return false;
  const retained = boundDatabases(state, live, planned);
  let found = false;
  for (const {name, id} of bound) {
    const [tables] = await query(api, id, "SELECT name FROM sqlite_master WHERE type='table' AND name='rer_dependency_link'");
    if (!tables.results.length) continue;
    const [links] = await query(api, id, `SELECT 1 FROM rer_dependency_link WHERE interface='oidc-provider@1' AND issuer=${literal(issuer)} AND needs_relink=0`);
    if (!links.results.length) continue;
    if (found || !retained.some(row => row.name === name && row.id === id)) return false;
    found = true;
  }
  return found;
}

export async function claimedOwnerEmail(api, state, live, planned) {
  const databases = [];
  for (const {id} of boundDatabases(state, live, planned)) {
    const [tables] = await query(api, id, "SELECT name FROM sqlite_master WHERE type='table' AND name='oa_bootstrap'");
    if (tables.results.length) databases.push(id);
  }
  if (!databases.length) return;
  assert(databases.length === 1, 'owner-signin-ambiguous');
  const [owners] = await query(api, databases[0], `SELECT o.email ${activeOwner}`);
  return owners.results[0]?.email;
}

/** `rer signin`: with the same Cloudflare credentials that deployed this Worker, write a
 * one-time grant for the claimed owner into the deployment's own auth D1 and return the
 * link. Only the token's SHA-256 reaches the database; the token itself exists only in
 * the returned link. Refuses unless the live Worker is the one this record deployed. */
export async function ownerSignin({ api: provider, target, statePath, clock = Date.now, settle = {}, notice }) {
  const api = withSettledLists(withScopeHints(provider), settle);
  assert(target?.accountId === api.accountId, 'owner-account-mismatch');
  return withStateLock(statePath, () => signinLocked({api,target,statePath,clock,notice}));
}

/** Under the deployment record's lock, once the live Worker is the one this record deployed:
 * the deployment's origin and the one D1 database that holds `table` (a list: the first
 * name any database holds wins, returned as `table`). */
export async function deployedAuth({api,target,statePath,notice,table,unsupported,ambiguous}) {
  const state = await readOwnerState(statePath, target);
  assertSettledReceipt(state);
  const live = await checkWorkerIdentity(api, target.worker, state, () => writeOwnerState(statePath,state), {adoptSettings:true,notice});
  return authDatabase(api, state, live, {origin:state.receipt.origin ?? target.origin, table, unsupported, ambiguous});
}

async function authDatabase(api, state, live, {origin, table, unsupported, ambiguous}) {
  const ids = boundDatabases(state, live).map(row => row.id);
  const names = [table].flat(), held = new Map();
  for (const id of ids) held.set(id, new Set((await query(api, id, `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${names.map(literal).join(',')})`))[0].results.map(row => row.name)));
  const name = names.find(candidate => [...held.values()].some(set => set.has(candidate)));
  if (!name) throw Object.assign(new Error(unsupported), { origin });
  const holding = ids.filter(id => held.get(id).has(name));
  assert(holding.length === 1, ambiguous);
  return { origin, database: holding[0], table: name };
}

const signinTable = {table:'oa_owner_signins',unsupported:'owner-signin-unsupported',ambiguous:'owner-signin-ambiguous'};

/** The owner a sign-in link of this Worker would be for, without writing one. Throws as ownerSignin does. */
export async function recordedOwner(api, state, live, origin) {
  const { database } = await authDatabase(api, state, live, {...signinTable, origin:state.receipt.origin ?? origin});
  const [owner] = (await query(api, database, `SELECT o.id,o.email ${activeOwner}`))[0].results;
  assert(owner, 'owner-not-claimed');
  return owner;
}

async function signinLocked({api,target,statePath,clock,notice}) {
  const { origin, database } = await deployedAuth({api,target,statePath,notice,...signinTable});
  const token = randomBytes(32).toString('base64url'), id = randomUUID(), now = clock();
  // The recorded owner: the claimed (bootstrap) owner first, as operator-auth's own owner() reads it.
  await query(api, database, `INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
    SELECT ${literal(id)},${literal(await ownerSigninDigest(token))},o.id,o.version,${now},${now + OWNER_SIGNIN_SECONDS * 1000}
    ${activeOwner}`);
  const [owner] = (await query(api, database, `SELECT o.email FROM oa_owner_signins g JOIN oa_operators o ON o.id=g.operator_id WHERE g.id=${literal(id)}`))[0].results;
  assert(owner, 'owner-not-claimed');
  // A deployment on a custom domain records the origin it serves; the account's workers.dev one is the fallback.
  const link = new URL(OWNER_SIGNIN_PATH, origin);
  link.searchParams.set('token', token);
  return { link: link.href, email: owner.email, expiresAt: now + OWNER_SIGNIN_SECONDS * 1000 };
}
