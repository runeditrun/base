import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { assert } from './validation.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { withScopeHints, withSettledLists, withStateLock } from './owner.mjs';
import { deployedAuth } from './owner-signin.mjs';
import { hashToken } from '../operator-auth/crypto.mjs';
import { SMOKE_AS, SMOKE_EMAIL, openSmokeAccount, shutSmokeAccount } from './smoke-account.mjs';
export { SMOKE_AS, SMOKE_EMAIL, closeSmokeAccount } from './smoke-account.mjs';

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
export const MEMBER_SIGNIN_SECONDS = 900;
// The member door a seed with its own accounts offers rer (see doorSignin).
export const MEMBER_DOOR_TABLE = 'oa_member_signins';
export const MEMBER_DOOR_PATH = '/auth/member-signin';
export const memberDoorDigest = token => createHash('sha256').update(`member-signin\0${token}`).digest('hex');
const fail = (code, details) => Object.assign(new Error(code), details);

// `origin` (rer smoke) names the public origin the deployment serves its sign-in on, when it is not the recorded one.
export async function memberSignin({ api: provider, target, statePath, as, sessionSecret, origin: publicOrigin, fetch = globalThis.fetch, clock = Date.now, settle = {}, notice }) {
  const api = withSettledLists(withScopeHints(provider), settle);
  assert(target?.accountId === api.accountId, 'owner-account-mismatch');
  assert(typeof sessionSecret === 'string' && sessionSecret.length > 0, 'member-signin-secret-missing');
  return withStateLock(statePath, () => signinLocked({ api, target, statePath, as, sessionSecret, publicOrigin, fetch, clock, notice }));
}

// Every write below also requires an active owner: a member added before the owner's
// claim would make operator-auth's empty-store bootstrap refuse that claim for good.
const OWNED = "EXISTS(SELECT 1 FROM oa_operators WHERE role='owner' AND status='active')";

async function signinLocked({ api, target, statePath, as, sessionSecret, publicOrigin, fetch, clock, notice }) {
  // rer smoke signs in only through operator-auth's own links, never a seed's member door.
  const { origin, database, table } = await deployedAuth({ api, target, statePath, notice, table: as === SMOKE_AS ? 'oa_tokens' : ['oa_tokens', MEMBER_DOOR_TABLE], unsupported: 'member-signin-unsupported', ambiguous: 'member-signin-ambiguous' });
  const rows = async sql => (await query(api, database, sql))[0].results;
  if (table === MEMBER_DOOR_TABLE) return doorSignin({ rows, origin: publicOrigin ?? origin, as, fetch, clock });
  return operatorLink({ rows, origin: publicOrigin ?? origin, as, sessionSecret, fetch, clock });
}

// The same account, audit, one-time token and withdrawal on an isolated smoke D1.
export function localSmokeSignin({ rows, origin, sessionSecret, fetch, clock = Date.now }) {
  return operatorLink({ rows, origin, as: SMOKE_AS, sessionSecret, fetch, clock });
}

async function operatorLink({ rows, origin, as, sessionSecret, fetch, clock }) {
  const tables = Object.fromEntries((await rows("SELECT name,sql FROM sqlite_master WHERE type='table' AND name IN ('oa_tokens','oa_auth_audit','oa_domain_rules','oa_step_up_challenges')")).map(row => [row.name, String(row.sql ?? '')]));
  if (!tables.oa_tokens?.includes("'magic'")) throw fail('member-signin-unsupported', { origin });
  if (!(await rows(`SELECT 1 AS owned WHERE ${OWNED}`)).length) throw fail('owner-not-claimed');
  const smoke = as === SMOKE_AS, keeper = as === OPERATOR_AS, email = smoke ? SMOKE_EMAIL : keeper ? OPERATOR_EMAIL : as.trim().toLowerCase();
  // A domain rule sends that domain's members through its identity provider; an email link would be refused at the POST.
  if (tables.oa_domain_rules !== undefined && (await rows(`SELECT 1 AS ruled FROM oa_domain_rules WHERE domain=${literal(email.slice(email.lastIndexOf('@') + 1))}`)).length) throw fail('member-provider-required', { email });
  const find = async () => (await rows(`SELECT id,email,role,status,version FROM oa_operators WHERE email=${literal(email)}`))[0];
  let person, created = null, opened = null;
  if (smoke) { opened = await openSmokeAccount({ rows, owned: OWNED, clock }); person = opened.person; }
  else person = await find();
  if (!person && keeper) {
    const id = randomUUID(), now = clock();
    const [row] = await rows(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at) SELECT ${literal(id)},${literal(email)},'rer operator','member','active',${now} WHERE ${OWNED}
      ON CONFLICT(email) DO NOTHING RETURNING id`);
    // The owner's audit names rer, not the owner, as who added it.
    if (row?.id === id && tables.oa_auth_audit !== undefined) await rows(`INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) VALUES(${literal(randomUUID())},'rer signin --as operator','operator:rer-added',${literal(id)},${now})`);
    if (row?.id === id) created = id;
    person = await find();
  }
  if (!person) throw fail('member-not-found', { email });
  if (person.role === 'owner') throw fail('member-is-owner', { email });
  if (person.status !== 'active') throw fail('member-not-active', { email, status: person.status });
  // The Worker's own email-link token: 32 random bytes, stored only as its keyed digest.
  const token = randomBytes(32).toString('base64url'), id = randomUUID(), now = clock(), expiresAt = now + MEMBER_SIGNIN_SECONDS * 1000;
  const withdraw = async () => {
    await rows(created ? `DELETE FROM oa_tokens WHERE id=${literal(id)}` : `UPDATE oa_tokens SET revoked_at=${clock()} WHERE id=${literal(id)}`);
    if (created) await rows(`DELETE FROM oa_operators WHERE id=${literal(created)} AND NOT EXISTS(SELECT 1 FROM oa_sessions WHERE operator_id=${literal(created)}) AND NOT EXISTS(SELECT 1 FROM oa_tokens WHERE operator_id=${literal(created)})`);
    // The smoke account opened for this link does not stay open because the link failed.
    if (opened) closed = await shutSmokeAccount({ rows, clock }).then(result => result.closed, () => false);
  };
  // Whatever fails once the smoke account is open (a refused page, a provider error) closes it
  // again, and the error says whether that close was confirmed.
  let closed;
  try { return await issue(); }
  catch (error) {
    if (opened) {
      if (closed === undefined) closed = await shutSmokeAccount({ rows, clock }).then(result => result.closed, () => false);
      error.smokeClosed = closed;
    }
    throw error;
  }
  // Why the Worker's page did not take the link. It answers 400 to a link it does not know, whether
  // rer keyed it with another secret or the app's own sign-in rules leave the person out. A step-up
  // proof is keyed the same way and asks nothing of those rules, so its page tells the two apart. The
  // one written here names a session that does not exist, so it can confirm nothing, and is removed at once.
  async function refusal(status) {
    if (status !== 400) return 'unanswered';
    const current = await find();
    if (current?.id !== person.id || Number(current.version) !== Number(person.version) || current.status !== 'active') return 'changed';
    if (tables.oa_step_up_challenges === undefined) return undefined;
    const token = randomBytes(32).toString('base64url'), id = randomUUID(), now = clock();
    const link = new URL('/auth/confirm', origin);
    link.searchParams.set('token', token);
    try {
      await rows(`INSERT INTO oa_step_up_challenges(id,token_hash,session_id,operator_id,operator_version,action,return_to,created_at,expires_at)
        VALUES(${literal(id)},${literal(await hashToken(sessionSecret, 'link', token))},${literal(`rer-signin:${id}`)},${literal(person.id)},${Number(person.version)},'rer:signin-check','/app',${now},${now + 60000})`);
      const known = await confirmationStatus(fetch, link);
      return known === 200 ? 'person' : known === 400 ? 'secret' : undefined;
    } finally { await rows(`DELETE FROM oa_step_up_challenges WHERE id=${literal(id)}`); }
  }
  async function issue() {
  await rows(`INSERT INTO oa_tokens(id,token_hash,kind,operator_id,operator_version,return_to,created_at,expires_at)
    SELECT ${literal(id)},${literal(await hashToken(sessionSecret, 'link', token))},'magic',o.id,o.version,'/app',${now},${expiresAt}
    FROM oa_operators o WHERE o.id=${literal(person.id)} AND o.version=${Number(person.version)} AND o.status='active' AND o.role!='owner' AND ${OWNED}`);
  if ((await rows(`SELECT id FROM oa_tokens WHERE id=${literal(id)}`)).length !== 1) { await withdraw(); throw fail('member-changed', { email, withdrawn: true }); }
  const link = new URL('/auth/confirm', origin);
  link.searchParams.set('token', token);
  // The Worker's own confirmation page says whether this deployment redeems the token,
  // for example with the secret rer kept.
  const status = await confirmationStatus(fetch, link);
  if (status !== 200) {
    const reason = await refusal(status).catch(() => undefined);
    await withdraw();
    if (reason === 'changed') throw fail('member-changed', { email, withdrawn: true });
    throw fail('member-link-refused', { origin, email, role: person.role, reason, status: String(status).slice(0, 40), withdrawn: true });
  }
  return { link: link.href, email: person.email, role: person.role, expiresAt, created: Boolean(created || opened?.created), ...(opened ? { reopened: opened.reopened, wasActive: opened.wasActive } : {}) };
  }
}

// Read a deployment's own confirmation page for a link (a GET never consumes it).
// Bounded: the deployment record stays locked until this answers.
async function confirmationStatus(fetch, link) {
  let status;
  try { const page = await fetch(link.href, { redirect: 'manual', headers: { accept: 'text/html' }, signal: AbortSignal.timeout(15000) }); status = page.status; await page.body?.cancel(); }
  catch (error) { status = error?.cause?.code ?? error?.name ?? 'fetch-failed'; }
  return status;
}

// A seed with its own accounts composes operator-auth over its own people and proofs,
// keyed its own way, so it cannot redeem a token rer keys. It offers rer a door instead:
// rer writes a single-use grant naming the email (only the token's SHA-256) into
// oa_member_signins, and the seed's own /auth/member-signin confirms it and signs that
// active member, never an owner, in to /app; for operator@rer.invalid it adds the member
// account first. When the seed also projects its people as oa_operators, rer refuses an
// unclaimed deployment, an owner, an unknown or inactive person before writing anything.
async function doorSignin({ rows, origin, as, fetch, clock }) {
  const keeper = as === OPERATOR_AS, email = keeper ? OPERATOR_EMAIL : as.trim().toLowerCase();
  let person;
  if ((await rows("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name='oa_operators'")).length) {
    if (!(await rows(`SELECT 1 AS owned WHERE ${OWNED}`)).length) throw fail('owner-not-claimed');
    person = (await rows(`SELECT email,role,status FROM oa_operators WHERE lower(email)=${literal(email)}`))[0];
    if (!person && !keeper) throw fail('member-not-found', { email });
    if (person?.role === 'owner') throw fail('member-is-owner', { email });
    if (person && person.status !== 'active') throw fail('member-not-active', { email, status: person.status });
  }
  const token = randomBytes(32).toString('base64url'), id = randomUUID(), now = clock(), expiresAt = now + MEMBER_SIGNIN_SECONDS * 1000;
  await rows(`INSERT INTO ${MEMBER_DOOR_TABLE}(id,token_hash,email,created_at,expires_at) VALUES(${literal(id)},${literal(memberDoorDigest(token))},${literal(email)},${now},${expiresAt})`);
  const link = new URL(MEMBER_DOOR_PATH, origin);
  link.searchParams.set('token', token);
  const status = await confirmationStatus(fetch, link);
  if (status !== 200) {
    await rows(`DELETE FROM ${MEMBER_DOOR_TABLE} WHERE id=${literal(id)}`);
    throw fail('member-link-refused', { origin, status: String(status).slice(0, 40), door: true });
  }
  return { link: link.href, email: person?.email ?? email, role: person?.role ?? 'member', expiresAt, created: false, addedOnConfirm: keeper && !person };
}
