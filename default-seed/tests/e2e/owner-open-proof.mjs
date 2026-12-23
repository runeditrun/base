import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { HOSTED_ORIGIN, serveHosted } from '../../scripts/base-cli/cli/hosted-output.mjs';
import { agentConformanceNetwork } from '../../scripts/base-cli/cli/agent-network.mjs';
import { businessOpenSession, cookiesOf,prepareBusinessOpen } from '../../scripts/base-cli/cli/hosted-business-open.mjs';
import { createProtocol } from '../../scripts/base-cli/modules/agent-door/conformance/protocol.mjs';
import { heldPolicy } from '../../scripts/base-cli/modules/agent-door/conformance/crypto.mjs';
import { ownerSigninDigest } from '../../scripts/base-cli/modules/operator-auth/owner-signin-grant.mjs';
import { mapBusiness, trustBindings } from './business-link.mjs';

const email = 'synthetic-owner@example.com', APPROVAL = 'com.runeditrun/approval';

/** The built tool with mail off, claimed by whoever deployed it and linked to an invented Business. */
async function installation(root) {
 const trust = await trustBindings(email), setup = randomUUID(), ownerId = randomUUID();
 const hosted = await serveHosted(root, { fixturePreparation: true, outboundService: agentConformanceNetwork,
  bindings: { ...trust.bindings(HOSTED_ORIGIN), OWNER_EMAIL: email, SETUP_TOKEN: setup, MAIL_PROVIDER: 'none' } });
 try {
  const request = (url, init = {}) => hosted.fetch(new URL(url, hosted.origin).href.slice(hosted.origin.length + 1), init);
  const as = (cookie, path, body) => request(path, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
   headers: { Origin: hosted.origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } });
  const claimed = cookiesOf(await as(null, '/auth/bootstrap', { token: setup, displayName: 'Synthetic Owner' }));
  let rev = 0;
  const business = change => mapBusiness(request, trust.signer, hosted.origin, email, ownerId, null, { rev: ++rev, ...change });
  await business();
  const surface = JSON.parse(await readFile(join(root, 'agent-surface.json'), 'utf8'));
  const c = createProtocol({ fetch: request, origin: hosted.origin, surface, signer: trust.signer, person: { sub: ownerId, email, cookie: claimed },
   consent: randomUUID(), agentId: randomUUID(), business: 'synthetic-base-1', seq: 0, revision: 0, points: [] });
  await c.adopt(heldPolicy());
  return { hosted, as, business, c, claimed, ownerId, signer: trust.signer, db: await (await hosted.preparation()).database('DB') };
 } catch (error) { await hosted.close(); throw error; }
}

/** The session `rer signin` makes with the deployment's own credentials. */
async function terminalSession({ as, db }) {
 const token = randomBytes(32).toString('base64url'), now = Date.now();
 await db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
  SELECT ?,?,id,version,?,? FROM oa_operators WHERE role='owner'`).bind(randomUUID(), await ownerSigninDigest(token), now, now + 60_000).run();
 const response = await as(null, '/auth/owner-signin', { token });
 assert.ok(response.status < 400, `rer signin still signs in, got ${response.status}`);
 return cookiesOf(response);
}

/** The owner who opens the tool from the Business gives a first yes at once, without mail. Whoever only holds the
 * deployment reads the same request and decides nothing. */
export async function ownerOpenProof(root) {
 const tool = await installation(root), { hosted, as, business, c, claimed, ownerId, signer, db } = tool;
 const open = change => businessOpenSession(hosted, { signer, ownerId, ...change });
 const create = () => ({ name: 'Synthetic Customer', email: `synthetic-${randomUUID()}@example.com`, idempotency_key: randomUUID() });
 const hold = async () => {
  const args = create(), id = (await c.tool('base.people.create', args)).result._meta[APPROVAL].id, path = `/agents/api/approvals/${id}`;
  const { approval } = await (await as(claimed, path)).json();
  return { args, id, path, evidence: { revision: approval.revision, summary_sha256: approval.summary_sha256 } };
 };
 const runs = held => db.prepare('SELECT count(*) AS n FROM people WHERE email=?').bind(held.args.email).first('n');
 const refusal = async (cookie, path, body, why) => {
  const answer = await as(cookie, path, body);
  assert.deepEqual([answer.status, (await answer.json()).code], [403, 'person_proof_required'], `${why}: ${path}`);
 };
 const readsOnly = async (cookie, held, why) => {
  for (const action of ['approve', 'reject']) await refusal(cookie, `${held.path}/${action}`, held.evidence, why);
  for (const action of ['reviewed', 'flag', 'undo']) await refusal(cookie, `/agents/api/reviews/${review}/${action}`, {}, why);
  await refusal(cookie, '/agents/api/pause', { paused: false }, why);
  await refusal(cookie, '/agents/api/keys', { name: 'Synthetic own agent', access: 'work', days: 30 }, why);
  assert.equal((await (await as(cookie, held.path)).json()).approval.state, 'pending', why);
  assert.equal(await runs(held), 0, why);
  for (const path of ['/agents', `/agents/approvals/${held.id}`, '/agents/keys']) {
   const page = await (await as(cookie, path)).text();
   assert.match(page, /data-person-proof/, why);
   assert.doesNotMatch(page, /data-(?:approval|review)-action="|data-own-key-form/, why);
  }
 };
 let review;
 try {
  // One call already ran and waits for review. From here on the company wants a yes for every call.
  review = (await c.tool('base.people.create', create())).result._meta['com.runeditrun/review'].id;
  const policy = heldPolicy();
  await c.adopt({ ...policy, rules: policy.rules.filter(rule => rule.class === '*') });
  const held = await hold();
  await readsOnly(claimed, held, 'installation claim');
  await readsOnly(await terminalSession(tool), held, 'rer signin');
  await readsOnly(await open({ signed: false }), held, 'unsigned Open');

  // One thing wrong with the signed Open, and there is no session at all.
  const past = Math.floor(Date.now() / 1000) - 120;
  for (const [why, claims] of Object.entries({ expired: { iat: past, exp: past + 60 }, owner: { sub: randomUUID() }, installation: { installationId: randomUUID() },
   origin: { aud: 'https://another-tool.invalid' }, issuer: { iss: 'https://another-business.invalid' } })) {
   const answer = await (await prepareBusinessOpen(hosted, { signer, ownerId, claims })).begin();
   assert.equal(answer.status, 400, why);
   assert.deepEqual(answer.headers.getSetCookie(), [], why);
  }
  const once = await prepareBusinessOpen(hosted, { signer, ownerId }), browser = cookiesOf(await once.begin());
  const opened = await once.complete(browser);
  assert.equal(opened.status, 303);
  for (const replay of [() => once.begin(), () => once.complete(browser)]) assert.equal((await replay()).status, 400, 'replayed');

  // The owner's first yes, pressed twice, and it runs once.
  const owner = cookiesOf(opened);
  assert.match(await (await as(owner, `/agents/approvals/${held.id}`)).text(), /data-approval-action="approve"/);
  await Promise.all([1, 2].map(async () => (await as(owner, `${held.path}/approve`, held.evidence)).json()));
  assert.equal((await (await as(owner, held.path)).json()).approval.state, 'executed');
  assert.equal((await c.tool('base.people.create', held.args)).result.isError, false);
  assert.equal(await runs(held), 1, 'the approved call ran once');

  // The proof is in this browser and for this session. What the store holds, however it is rewritten, moves it nowhere.
  const [own, proof] = owner.split('; '), statement = proof.split('.')[2];
  const newest = () => db.prepare('SELECT id,token_hash,created_at,(SELECT count(*) FROM oa_step_up_challenges WHERE instr(return_to,?)>0) AS kept FROM oa_sessions ORDER BY rowid DESC LIMIT 1').bind(statement);
  const update = (sql, ...values) => db.prepare(sql).bind(...values).run();
  await open(); const row = await newest().first(), terminal = await terminalSession(tool), target = await newest().first();
  assert.equal(target.kept, 0, 'the store keeps no statement');
  await update('UPDATE oa_sessions SET created_at=? WHERE id=?', row.created_at, target.id);
  await update("UPDATE oa_step_up_challenges SET token_hash=?,action='owner:business-open' WHERE session_id=?", `business-open:${target.id}`, target.id);
  const moved = await hold();
  await readsOnly(terminal, moved, 'rer signin given the time of an Open');
  await readsOnly(`${terminal}; ${proof}`, moved, 'rer signin in the browser of an earlier Open');
  await readsOnly(own, moved, "the owner's session without the statement");
  await update("UPDATE oa_sessions SET token_hash='none' WHERE id=?", target.id);
  await update('UPDATE oa_sessions SET token_hash=? WHERE id=?', target.token_hash, row.id);
  await readsOnly(terminal, moved, 'rer signin given the row of an Open');

  // Without mail the owner is handed an invitation to pass on. Only an owner who shows they are there vouches for who joins by it.
  const joins = async inviter => {
   const { delivery, inviteUrl } = await (await as(inviter, '/auth/invite', { email: `synthetic-${randomUUID()}@example.com`, displayName: 'Synthetic Admin', role: 'admin' })).json();
   assert.equal(delivery, 'failed');
   const joined = cookiesOf(await as(null, '/auth/confirm', { token: new URL(inviteUrl).searchParams.get('token') }));
   assert.equal((await as(joined, '/auth/session')).status, 200);
   return (await as(joined, `/agents/api/reviews/${randomUUID()}/reviewed`, {})).status;
  };
  assert.deepEqual([await joins(await terminalSession(tool)), await joins(owner)], [403, 404], 'who joins by a link handed over');

  // The proof ends with the linked owner, the signing key, the session and the Business. Settings never move the link
  // to another person, so a tool linked anew is written as it is stored.
  const next = await hold();
  const link = owner => db.prepare('UPDATE bs_settings SET owner_id=? WHERE singleton=1').bind(owner).run();
  await link(randomUUID());
  await refusal(owner, '/agents/api/pause', { paused: false }, 'another Business owner');
  assert.equal((await as(owner, `${next.path}/approve`, next.evidence)).status, 403, 'another Business owner');
  assert.equal(await runs(next), 0, 'another Business owner');
  await link(ownerId);
  const last = await hold();
  await db.prepare("INSERT INTO ik_door_revoked_keys(installation_id,kid) VALUES('base:people',?)").bind(signer.kid).run();
  await readsOnly(owner, last, 'revoked key');
  await db.prepare('DELETE FROM ik_door_revoked_keys WHERE kid=?').bind(signer.kid).run();
  const leaving = await open();
  assert.ok((await as(leaving, '/auth/signout', {})).status < 400);
  assert.equal((await as(leaving, `${last.path}/approve`, last.evidence)).status, 401, 'signed out');
  assert.equal((await as(owner, '/agents/api/pause', { paused: false })).status, 200, 'still open elsewhere');
  await business({ detached: true });
  await refusal(owner, '/agents/api/pause', { paused: false }, 'disconnected');
  assert.equal((await (await as(owner, `${last.path}/approve`, last.evidence)).json()).approval.state, 'refused', 'disconnected');
  assert.equal(await runs(last), 0, 'disconnected');
  return { mail: 'off', firstYes: 'ran-once', readsOnly: ['installation claim', 'rer signin', 'unsigned Open'] };
 } finally { await hosted.close(); }
}
