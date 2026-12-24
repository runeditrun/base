import assert from 'node:assert/strict';
import { businessIssuer, cookie, finish, issuer, schema, start } from './business-issuer.mjs';

// Real OA store and routes. Only the issuer's write into the bound D1 is external.
export async function verifyBusinessOpen(r, member) {
  const { db, owner, form, mint } = await businessIssuer(r);
  await schema(db, 'owner-signin');
  const head = () => r.call(start, { method: 'HEAD' });
  assert.equal((await head()).headers.has('rer-business-open'), false);
  await schema(db, 'business-open');
  assert.equal((await head()).status, 204);
  const refused = async promise => {
    const response = await promise;
    assert.ok([400, 403, 404, 405].includes(response.status), String(response.status));
    assert.equal(cookie(response), undefined);
  };
  const g = await mint();
  // A tool that lands on no request says nothing of it and takes no such field.
  assert.equal((await head()).headers.has('rer-business-open-approval'), false);
  await refused(g.begin(issuer, undefined, { approval: crypto.randomUUID() }));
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
  // Someone else's account in this browser: the refusal page signs it out itself, and then the owner's Open goes through.
  const next = await mint(), nextProof = cookie(await next.begin()), html = { Accept: 'text/html' };
  const complete = held => form(finish, { businessOpen: next.id }, undefined, held, html), mismatch = await complete(nextProof + '; ' + member);
  assert.deepEqual([mismatch.status, mismatch.headers.get('referrer-policy')], [403, 'strict-origin']);
  assert.match(await mismatch.text(), /<form method="post" action="\/auth\/signout"><button type="submit" name="signout" value="1">Sign out</);
  const left = await form('/auth/signout', { signout: '1' }, undefined, member, html);
  assert.deepEqual([left.status, left.headers.get('location'), cookie(left).split('=')[1]], [303, '/signin', '']);
  assert.equal((await r.call('/auth/session', { cookie: member })).status, 401);
  assert.equal((await complete(nextProof)).status, 303);
}
