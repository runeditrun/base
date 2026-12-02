import { randomBytes, randomUUID } from 'node:crypto';
import { assert } from './validation.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { withScopeHints, withSettledLists, withStateLock } from './owner.mjs';
import { deployedAuth } from './owner-signin.mjs';
import { hashToken } from '../operator-auth/crypto.mjs';

// `rer signin --as`: a one-time sign-in link for a member (never the owner) of a hosted
// install whose auth is Base operator-auth. rer writes an ordinary email-link token
// (oa_tokens, kind 'magic') for that member straight into the deployment's auth D1, keyed
// with the session secret rer kept for this environment, so a Worker released before this
// door redeems it through its own /auth/confirm: single use, 15 minutes, a member session.
// A member never meets the owner's first run, so the owner's /setup stays as it was.
// `--as operator` names one member account rer keeps for agents; it is created on first use
// at a reserved address that never receives mail, and shows in the owner's team list.
export const OPERATOR_AS = 'operator';
export const OPERATOR_EMAIL = 'operator@rer.invalid';
// `rer smoke` signs in as its own account, smoke@rer.invalid ("rer smoke"): an admin,
// because a core job writes records, and active only while a smoke runs. rer creates
// or reopens it for the run and closeSmokeAccount sets it inactive again, bumping its
// version and revoking its sessions and unused links, so it holds no access between runs.
export const SMOKE_AS = 'smoke';
export const SMOKE_EMAIL = 'smoke@rer.invalid';
export const MEMBER_SIGNIN_SECONDS = 900;
const fail = (code, details) => Object.assign(new Error(code), details);

export async function memberSignin({ api: provider, target, statePath, as, sessionSecret, fetch = globalThis.fetch, clock = Date.now, settle = {}, notice }) {
  const api = withSettledLists(withScopeHints(provider), settle);
  assert(target?.accountId === api.accountId, 'owner-account-mismatch');
  assert(typeof sessionSecret === 'string' && sessionSecret.length > 0, 'member-signin-secret-missing');
  return withStateLock(statePath, () => signinLocked({ api, target, statePath, as, sessionSecret, fetch, clock, notice }));
}

// Every write below also requires an active owner: a member added before the owner's
// claim would make operator-auth's empty-store bootstrap refuse that claim for good.
const OWNED = "EXISTS(SELECT 1 FROM oa_operators WHERE role='owner' AND status='active')";

async function signinLocked({ api, target, statePath, as, sessionSecret, fetch, clock, notice }) {
  const { origin, database } = await deployedAuth({ api, target, statePath, notice, table: 'oa_tokens', unsupported: 'member-signin-unsupported', ambiguous: 'member-signin-ambiguous' });
  const rows = async sql => (await query(api, database, sql))[0].results;
  const tables = Object.fromEntries((await rows("SELECT name,sql FROM sqlite_master WHERE type='table' AND name IN ('oa_tokens','oa_auth_audit','oa_domain_rules')")).map(row => [row.name, String(row.sql ?? '')]));
  if (!tables.oa_tokens?.includes("'magic'")) throw fail('member-signin-unsupported', { origin });
  if (!(await rows(`SELECT 1 AS owned WHERE ${OWNED}`)).length) throw fail('owner-not-claimed');
  const smoke = as === SMOKE_AS, keeper = as === OPERATOR_AS || smoke, email = smoke ? SMOKE_EMAIL : keeper ? OPERATOR_EMAIL : as.trim().toLowerCase();
  // A domain rule sends that domain's members through its identity provider; an email link would be refused at the POST.
  if (tables.oa_domain_rules !== undefined && (await rows(`SELECT 1 AS ruled FROM oa_domain_rules WHERE domain=${literal(email.slice(email.lastIndexOf('@') + 1))}`)).length) throw fail('member-provider-required', { email });
  const find = async () => (await rows(`SELECT id,email,role,status,version FROM oa_operators WHERE email=${literal(email)}`))[0];
  let person = await find(), created = null, reopened = false;
  if (!person && keeper) {
    const id = randomUUID(), now = clock();
    const [row] = await rows(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at) SELECT ${literal(id)},${literal(email)},${literal(smoke ? 'rer smoke' : 'rer operator')},${literal(smoke ? 'admin' : 'member')},'active',${now} WHERE ${OWNED}
      ON CONFLICT(email) DO NOTHING RETURNING id`);
    // The owner's audit names rer, not the owner, as who added it.
    if (row?.id === id && tables.oa_auth_audit !== undefined) await rows(`INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) VALUES(${literal(randomUUID())},${literal(smoke ? 'rer smoke' : 'rer signin --as operator')},${literal(smoke ? 'operator:rer-smoke-added' : 'operator:rer-added')},${literal(id)},${now})`);
    if (row?.id === id) created = id;
    person = await find();
  } else if (smoke && person) {
    // rer's own smoke account, left inactive by the last run: reopen it for this one. Its role stays
    // whatever it is now; an account someone made an owner, or invited, is never touched.
    if (person.role === 'owner' || person.status === 'invited') throw fail('smoke-account-changed', { email });
    if (person.status === 'inactive') {
      const now = clock();
      await rows(`UPDATE oa_operators SET status='active',version=version+1 WHERE id=${literal(person.id)} AND version=${Number(person.version)} AND status='inactive' AND role!='owner' AND ${OWNED}`);
      if (tables.oa_auth_audit !== undefined) await rows(`INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) VALUES(${literal(randomUUID())},'rer smoke','operator:rer-smoke-opened',${literal(person.id)},${now})`);
      reopened = true;
      person = await find();
    }
  }
  if (!person) throw fail('member-not-found', { email });
  if (person.role === 'owner') throw fail('member-is-owner', { email });
  if (person.status !== 'active') throw fail('member-not-active', { email, status: person.status });
  // The Worker's own email-link token: 32 random bytes, stored only as its keyed digest.
  const token = randomBytes(32).toString('base64url'), id = randomUUID(), now = clock(), expiresAt = now + MEMBER_SIGNIN_SECONDS * 1000;
  const withdraw = async () => {
    await rows(created ? `DELETE FROM oa_tokens WHERE id=${literal(id)}` : `UPDATE oa_tokens SET revoked_at=${clock()} WHERE id=${literal(id)}`);
    if (created) await rows(`DELETE FROM oa_operators WHERE id=${literal(created)} AND NOT EXISTS(SELECT 1 FROM oa_sessions WHERE operator_id=${literal(created)}) AND NOT EXISTS(SELECT 1 FROM oa_tokens WHERE operator_id=${literal(created)})`);
  };
  await rows(`INSERT INTO oa_tokens(id,token_hash,kind,operator_id,operator_version,return_to,created_at,expires_at)
    SELECT ${literal(id)},${literal(await hashToken(sessionSecret, 'link', token))},'magic',o.id,o.version,'/app',${now},${expiresAt}
    FROM oa_operators o WHERE o.id=${literal(person.id)} AND o.version=${Number(person.version)} AND o.status='active' AND o.role!='owner' AND ${OWNED}`);
  if ((await rows(`SELECT id FROM oa_tokens WHERE id=${literal(id)}`)).length !== 1) { await withdraw(); throw fail('member-changed', { email }); }
  const link = new URL('/auth/confirm', origin);
  link.searchParams.set('token', token);
  // Read the Worker's own confirmation page (a GET never consumes the link): it says
  // whether this deployment redeems the token, for example with the secret rer kept.
  // Bounded: the deployment record stays locked until this answers.
  let status;
  try { const page = await fetch(link.href, { redirect: 'manual', headers: { accept: 'text/html' }, signal: AbortSignal.timeout(15000) }); status = page.status; await page.body?.cancel(); }
  catch (error) { status = error?.cause?.code ?? error?.name ?? 'fetch-failed'; }
  if (status !== 200) {
    await withdraw();
    throw fail('member-link-refused', { origin, status: String(status).slice(0, 40) });
  }
  return { link: link.href, email: person.email, role: person.role, expiresAt, created: Boolean(created), ...(smoke ? { reopened } : {}) };
}

/** After a smoke: rer's smoke account goes inactive with a new version, and its sessions and
 * unused links are revoked, so nothing it opened outlives the run. Returns what it found. */
export async function closeSmokeAccount({ api: provider, target, statePath, clock = Date.now, settle = {}, notice }) {
  const api = withSettledLists(withScopeHints(provider), settle);
  assert(target?.accountId === api.accountId, 'owner-account-mismatch');
  return withStateLock(statePath, async () => {
    const { database } = await deployedAuth({ api, target, statePath, notice, table: 'oa_tokens', unsupported: 'member-signin-unsupported', ambiguous: 'member-signin-ambiguous' });
    const rows = async sql => (await query(api, database, sql))[0].results;
    const [person] = await rows(`SELECT id,role,status FROM oa_operators WHERE email=${literal(SMOKE_EMAIL)}`);
    if (!person || person.role === 'owner') return { closed: false };
    const now = clock(), audit = (await rows("SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='oa_auth_audit'")).length;
    await rows(`UPDATE oa_operators SET status='inactive',version=version+1 WHERE id=${literal(person.id)} AND role!='owner' AND status='active'`);
    await rows(`UPDATE oa_sessions SET revoked_at=${now} WHERE operator_id=${literal(person.id)} AND revoked_at IS NULL`);
    await rows(`UPDATE oa_tokens SET revoked_at=${now} WHERE operator_id=${literal(person.id)} AND consumed_at IS NULL AND revoked_at IS NULL`);
    if (audit) await rows(`INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) VALUES(${literal(randomUUID())},'rer smoke','operator:rer-smoke-closed',${literal(person.id)},${now})`);
    const [after] = await rows(`SELECT status FROM oa_operators WHERE id=${literal(person.id)}`);
    return { closed: after?.status === 'inactive' };
  });
}
