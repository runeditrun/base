import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ownerSigninDigest } from '../owner-signin-grant.mjs';
import { opaqueToken } from '../crypto.mjs';
import { applySql } from './apply-sql.mjs';

const issuer = 'https://business.test';
const start = '/auth/business-open', finish = '/auth/owner-signin';
const navigation = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Content-Type': 'application/x-www-form-urlencoded' };
const cookie = response => response.headers.get('set-cookie')?.split(';')[0];

// Real OA store and routes. Only the issuer's write into the bound D1 is external.
export async function verifyBusinessOpen(r, member) {
  const db = await r.db;
  const schema = async name => applySql(db, await readFile(new URL('../accounts/schema/' + name + '.sql', import.meta.url), 'utf8'));
  await schema('owner-signin');
  const head = () => r.call(start, { method: 'HEAD' });
  assert.equal((await head()).headers.has('rer-business-open'), false);
  await schema('business-open');
  assert.equal((await head()).status, 204);
  const form = (path, fields, origin, cookie, extra) => r.call(path, { method: 'POST', origin, cookie,
    body: new URLSearchParams(fields).toString(), headers: { ...navigation, ...extra } });
  const owner = await db.prepare('SELECT claim_id FROM oa_bootstrap WHERE singleton=1').first('claim_id');
  async function mint({ tool = r.config.origin, age = 1000, duration = 60000, version = 0, target = owner } = {}) {
    const id = 'business_open:' + crypto.randomUUID(), token = opaqueToken(), created = Date.now() - age;
    await db.prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
      SELECT ?,?,id,version+?,?,?,?,? FROM oa_operators WHERE id=?`)
      .bind(id, await ownerSigninDigest(token), version, created, created + duration, issuer, tool, target).run();
    return { token, id, begin: (origin = issuer, extra) => form(start, { token }, origin, undefined, extra),
      complete: (proof, origin, extra = {}) => form(finish, { businessOpen: id, ...extra }, origin, proof) };
  }
  const refused = async promise => {
    const response = await promise;
    assert.ok([400, 403, 404, 405].includes(response.status), String(response.status));
    assert.equal(cookie(response), undefined);
  };
  const g = await mint();
  for (const method of ['GET', 'HEAD']) {
    await refused(r.call(start + '?token=' + g.token, { method }));
    await refused(r.call(finish + '?token=' + g.token, { method }));
  }
  await refused(form(finish, { token: g.token }));
  for (const origin of ['null', r.config.origin, 'https://other.test']) await refused(g.begin(origin));
  for (const extra of [{ 'Sec-Purpose': 'prefetch' }, { 'Sec-Fetch-Dest': 'iframe' }, { Host: 'other.test' }]) await refused(g.begin(issuer, extra));
  const memberId = await db.prepare("SELECT id FROM oa_operators WHERE role='member'").first('id');
  for (const values of [{ age: 70000 }, { age: -60000 }, { duration: 90000 }, { version: -1 }, { target: memberId }, { tool: 'https://other.test' }]) {
    await refused((await mint(values)).begin());
  }
  // A sole active owner cannot stand in for a retired claim, even mid-exchange.
  const retire = () => db.prepare("UPDATE oa_bootstrap SET claim_id='retired-owner-claim'").run();
  const restore = () => db.prepare('UPDATE oa_bootstrap SET claim_id=?').bind(owner).run();
  await retire();
  await refused(g.begin());
  await restore();
  const pending = await mint(), pendingProof = cookie(await pending.begin());
  assert.ok(pendingProof);
  await retire();
  await refused(pending.complete(pendingProof));
  await restore();
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES ('!earlier','other@example.com','Other owner','owner','active',1)`).run();
  await refused((await mint({ target: '!earlier' })).begin());
  const first = await g.begin(), proof = cookie(first);
  assert.equal(first.status, 200);
  assert.ok(proof && !(await first.text()).includes(g.token));
  await refused(g.complete());
  await refused(g.complete(proof, issuer));
  await refused(g.complete(proof, undefined, { token: g.token }));
  await refused(g.complete(proof + '; ' + member));
  assert.equal((await db.prepare('SELECT count(*) n FROM oa_business_opens WHERE consumed_at IS NOT NULL').first()).n, 0);
  const results = await Promise.all([g.complete(proof), g.complete(proof)]);
  assert.deepEqual(results.map(res => res.status).sort(), [303, 400]);
  const opened = results.find(res => res.status === 303);
  assert.equal(opened.headers.get('location'), '/app');
  const current = cookie(opened);
  const { operator } = await (await r.call('/auth/session', { cookie: current })).json();
  assert.equal(operator.role, 'owner');
  assert.equal(operator.id, owner);
  const audit = await db.prepare("SELECT actor_id FROM oa_auth_audit WHERE action='owner:business-open' AND value=?").bind(g.id).all();
  assert.deepEqual(audit.results, [{ actor_id: operator.id }]);
  const change = await r.call('/auth/email', { method: 'POST', cookie: current, input: { email: 'new@example.com' } });
  assert.equal(change.status, 403);
  assert.equal((await change.json()).error, 'step_up_required');
  await refused(g.begin());
  const stale = await mint(), staleProof = cookie(await stale.begin());
  await db.prepare("UPDATE oa_operators SET version=version+1 WHERE id=?").bind(operator.id).run();
  await refused(stale.complete(staleProof));
}
