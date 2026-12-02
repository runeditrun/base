import { randomBytes, randomUUID } from 'node:crypto';
import { assert } from './validation.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { assertSettledReceipt, checkWorkerIdentity, readOwnerState, withScopeHints, withSettledLists, withStateLock, writeOwnerState } from './owner.mjs';
import { OWNER_SIGNIN_PATH, OWNER_SIGNIN_SECONDS, ownerSigninDigest } from '../operator-auth/owner-signin-grant.mjs';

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
  await checkWorkerIdentity(api, target.worker, state, () => writeOwnerState(statePath,state), {adoptSettings:true,notice});
  const ids = Object.values(state.owned.d1).filter(entry => entry.status === 'created' && entry.id).map(entry => entry.id);
  const names = [table].flat(), held = new Map(), origin = state.receipt.origin ?? target.origin;
  for (const id of ids) held.set(id, new Set((await query(api, id, `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${names.map(literal).join(',')})`))[0].results.map(row => row.name)));
  const name = names.find(candidate => [...held.values()].some(set => set.has(candidate)));
  if (!name) throw Object.assign(new Error(unsupported), { origin });
  const holding = ids.filter(id => held.get(id).has(name));
  assert(holding.length === 1, ambiguous);
  return { origin, database: holding[0], table: name };
}

async function signinLocked({api,target,statePath,clock,notice}) {
  const { origin, database } = await deployedAuth({api,target,statePath,notice,table:'oa_owner_signins',unsupported:'owner-signin-unsupported',ambiguous:'owner-signin-ambiguous'});
  const token = randomBytes(32).toString('base64url'), id = randomUUID(), now = clock();
  // The recorded owner: the claimed (bootstrap) owner first, as operator-auth's own owner() reads it.
  await query(api, database, `INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
    SELECT ${literal(id)},${literal(await ownerSigninDigest(token))},o.id,o.version,${now},${now + OWNER_SIGNIN_SECONDS * 1000}
    FROM oa_operators o LEFT JOIN oa_bootstrap b ON b.claim_id=o.id WHERE o.role='owner' AND o.status='active'
    ORDER BY b.claim_id IS NULL, o.created_at, o.id LIMIT 1`);
  const [owner] = (await query(api, database, `SELECT o.email FROM oa_owner_signins g JOIN oa_operators o ON o.id=g.operator_id WHERE g.id=${literal(id)}`))[0].results;
  assert(owner, 'owner-not-claimed');
  // A deployment on a custom domain records the origin it serves; the account's workers.dev one is the fallback.
  const link = new URL(OWNER_SIGNIN_PATH, origin);
  link.searchParams.set('token', token);
  return { link: link.href, email: owner.email, expiresAt: now + OWNER_SIGNIN_SECONDS * 1000 };
}
