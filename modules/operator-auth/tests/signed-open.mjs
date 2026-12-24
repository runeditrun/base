import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ownerSigninDigest } from '../owner-signin-grant.mjs';
import { hashToken, opaqueToken } from '../crypto.mjs';
import { signJws } from '../../agent-door/conformance/crypto.mjs';
import { businessOpenProof } from '../../owner-claim/business-open.mjs';
import { importDoorSchema } from '../../import-kit/src/door/schema.ts';
import { applySql } from './apply-sql.mjs';
import { businessIssuer, cookie, issuer, schema, start } from './business-issuer.mjs';
import { runtime, SECRET } from './runtime.mjs';

const kid = 'business-1', installationId = 'installation-1', ownerId = 'business-owner-1', doorKey = 'app:door';
const keyPair = () => crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);

/** Which sessions show that the person is there. `issue` and `invite` mail and confirm real links. */
export async function verifySignedOpen({ issue, invite }) {
  const [pair, stranger] = await Promise.all([keyPair(), keyPair()]);
  const trust = { issuer, installationId, appOrigin: 'https://auth.test', publicKeys: { [kid]: await crypto.subtle.exportKey('jwk', pair.publicKey) } };
  const waiting = crypto.randomUUID(), unreadable = crypto.randomUUID();
  const r = await runtime({}, { businessOpen: { trust, doorKey }, requests: { waiting, unreadable } });
  try {
    const claimed = await r.bootstrap(), { db, owner, form, mint } = await businessIssuer(r);
    await schema(db, 'owner-signin'); await schema(db, 'business-open');
    for (const file of ['0001_business_settings', '0002_business_people']) await applySql(db, await readFile(new URL(`../../business-settings/schema/${file}.sql`, import.meta.url), 'utf8'));
    await db.prepare(importDoorSchema.find(sql => sql.includes('ik_door_revoked_keys'))).run();
    const offered = async () => {
      const { headers } = await r.call(start, { method: 'HEAD' }), signed = headers.get('rer-business-open-signed');
      assert.equal(headers.get('rer-business-open-approval'), signed, 'a request is taken with a signed Open');
      return signed;
    };
    const proves = async value => (await r.call('/test/proves-person', { cookie: value })).json();
    assert.equal(await offered(), null, 'an app the Business has not linked an owner to asks for no signed Open');
    await db.prepare('INSERT INTO bs_settings(singleton,document,owner_id) VALUES(1,?,?)')
      .bind(JSON.stringify({ iss: issuer, aud: r.config.origin, sub: installationId }), ownerId).run();
    assert.equal(await offered(), '1');

    const sign = ({ id }, { key = pair.privateKey, by = kid, typ = 'rer-business-open+jwt', age = 0, life = 60, ...claims } = {}) => {
      const iat = Math.floor(Date.now() / 1000) - age;
      return signJws(key, by, typ, { v: 1, iss: issuer, aud: r.config.origin, installationId, sub: ownerId, jti: id, iat, exp: iat + life, ...claims });
    };
    const refused = async response => { assert.equal((await response).status, 400); assert.equal(cookie(await response), undefined); };
    const open = async claims => {
      const g = await mint(), signed = claims === null ? {} : { signed: await sign(g, claims) };
      const page = await g.begin(issuer, undefined, signed);
      assert.equal(page.status, 200);
      const done = await g.complete(cookie(page), undefined, signed);
      assert.equal(done.status, 303);
      const [own, kept] = done.headers.getSetCookie();
      return { g, signed, page: await page.text(), proof: cookie(page), session: [own, kept].filter(Boolean).map(value => value.split(';')[0]).join('; '), own: cookie(done), kept };
    };

    const opened = await open();
    assert.ok(opened.page.includes(`name="signed" value="${opened.signed.signed}"`));
    assert.equal(await proves(opened.session), true, 'the linked owner opened it from the Business');
    const change = await r.call('/auth/email', { method: 'POST', cookie: opened.session, input: { email: 'new@example.com' } });
    assert.equal((await change.json()).error, 'step_up_required', 'a signed Open is no step-up');
    const proven = async value => (await r.call('/test/proven', { cookie: value })).json();
    assert.equal(await proven(opened.session), true, 'the owner who has just opened it may take the backup');

    // An Open may name the request it was pressed on. Only one that waits for this owner is landed on; any other value
    // signs in all the same, at the list, and never comes back in the page as it was sent.
    const lands = async (sent, change = carried => carried) => {
      const g = await mint(), signed = { signed: await sign(g) }, named = value => value === undefined ? {} : { approval: value };
      const page = await g.begin(issuer, undefined, { ...signed, ...named(sent) }), html = await page.text();
      const carried = /name="approval" value="([^"]*)"/.exec(html)?.[1];
      const done = await g.complete(cookie(page), undefined, { ...signed, ...named(change(carried)) });
      assert.deepEqual([page.status, done.status], [200, 303], String(sent));
      assert.equal(await proves(done.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')), true, String(sent));
      return [carried, done.headers.get('location')];
    };
    const request = '/agents/approvals/' + waiting, unknown = crypto.randomUUID();
    assert.deepEqual(await lands(undefined), [undefined, '/app'], 'without a request, as before');
    assert.deepEqual(await lands(waiting), [waiting, request]);
    for (const id of [unknown, unreadable]) assert.deepEqual(await lands(id), [id, '/agents']);
    for (const value of ['', 'x', waiting.toUpperCase(), waiting + '\n', waiting + '/', request, '/app', '//other.test', 'https://other.test/' + waiting, '"><script>'])
      assert.deepEqual(await lands(value), ['', '/agents'], value);
    // The second form cannot name another request than the Business did.
    for (const sent of [undefined, 'x', unknown]) assert.equal((await lands(sent, () => waiting))[1], '/agents', String(sent));
    const wrong = await mint(), other = { signed: await sign(wrong, { sub: 'another-owner' }), approval: waiting };
    await refused(wrong.begin(issuer, undefined, other));
    await refused(wrong.complete(cookie(await wrong.begin(issuer, undefined, { approval: waiting })), undefined, other));
    await refused(wrong.begin(issuer, undefined, { approval: waiting, returnTo: request }));

    // Holding the deployment is not being the owner.
    const link = opaqueToken(), now = Date.now();
    await db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at) SELECT ?,?,id,version,?,? FROM oa_operators WHERE id=?`)
      .bind(crypto.randomUUID(), await ownerSigninDigest(link), now, now + 60000, owner).run();
    const terminal = cookie(await r.call('/auth/owner-signin', { method: 'POST', input: { token: link } }));
    const unsigned = (await open(null)).session;
    for (const session of [claimed, terminal, unsigned]) {
      assert.equal((await r.call('/auth/session', { cookie: session })).status, 200);
      assert.equal(await proves(session), false);
    }
    assert.deepEqual([await proven(terminal), await proven(unsigned)], [true, false], 'an open session alone is asked for a proof');
    // Only the owner's browser holds the statement, and only for the session its Open began.
    assert.match(opened.kept, /^__Host-business-open-proof=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
    for (const { name } of (await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'oa%'").all()).results)
      assert.ok(!JSON.stringify((await db.prepare(`SELECT * FROM ${name}`).all()).results).includes(opened.signed.signed.split('.')[1]), `${name} keeps no statement`);
    const kept = opened.kept.split(';')[0], digest = value => hashToken(SECRET, 'session', value.split('=')[1]);
    const [mine, theirs] = await Promise.all([opened.own, terminal].map(digest));
    const update = (sql, ...values) => db.prepare(sql).bind(...values).run();
    const target = await db.prepare('SELECT id,created_at FROM oa_sessions WHERE token_hash=?').bind(theirs).first();
    await update('UPDATE oa_sessions SET created_at=(SELECT created_at FROM oa_sessions WHERE token_hash=?) WHERE id=?', mine, target.id);
    await update("UPDATE oa_step_up_challenges SET token_hash='business-open:'||session_id,action='owner:business-open',return_to=? WHERE session_id=?", opened.signed.signed, target.id);
    for (const session of [terminal, `${terminal}; ${kept}`, `${unsigned}; ${kept}`, opened.own, `${opened.session}; ${kept}`, opened.session.replace(/.$/, last => last === '0' ? '1' : '0')])
      assert.equal(await proves(session), false, 'a statement beside a session its Open did not begin');
    // Nor does another account of how the session began.
    await update(`INSERT INTO oa_tokens(id,token_hash,kind,operator_id,operator_version,return_to,created_at,expires_at) SELECT 'written','written','magic',id,version,'/app',1,2 FROM oa_operators WHERE id=?`, owner);
    for (const change of ["kind='password'", "kind='native',source_token_id='written'"]) {
      await update(`UPDATE oa_sessions SET ${change} WHERE id=?`, target.id);
      assert.equal(await proves(terminal), false, change);
    }
    // The row of the owner's session, answering to the other session's cookie.
    const swap = async (from, to) => { await update("UPDATE oa_sessions SET token_hash='none' WHERE token_hash=?", to); await update('UPDATE oa_sessions SET token_hash=? WHERE token_hash=?', to, from); };
    await swap(mine, theirs);
    for (const session of [terminal, `${terminal}; ${kept}`]) assert.equal(await proves(session), false, 'another cookie for the row of the Open');
    await swap(theirs, mine);
    assert.equal(await proves(opened.session), true);
    // Another Open in the same browser replaces both cookies. The older session elsewhere keeps its own.
    const again = await open();
    assert.equal(await proves(again.session), true);
    assert.equal(await proves(`${again.own}; ${kept}`), false);
    assert.equal(await proves(opened.session), true);
    // A statement no browser would keep.
    const long = await mint();
    await refused(long.begin(issuer, undefined, { signed: await signJws(pair.privateKey, 'x'.repeat(4000), 'rer-business-open+jwt', {}) }));
    const token = await issue(r), mailed = cookie(await r.call('/auth/confirm', { method: 'POST', input: { token } }));
    assert.equal(await proves(mailed), true);
    const member = await invite(r, mailed, 'admin@example.com', 'admin');
    assert.equal(await proves(member), true);
    // People are shown by their names: an editor takes no owner's, however it is written.
    const rename = async displayName => { const response = await r.call('/auth/display-name', { method: 'POST', cookie: member, input: { displayName } }); return [response.status, (await response.json()).error]; };
    const ownerName = await db.prepare('SELECT display_name FROM oa_operators WHERE id=?').bind(owner).first('display_name');
    for (const name of [ownerName, ` ${ownerName.toUpperCase()}\u200b `]) assert.deepEqual(await rename(name), [409, 'display_name_taken']);
    assert.deepEqual(await rename(`${ownerName} Junior`), [200, undefined]);
    const admin = await db.prepare("SELECT id FROM oa_operators WHERE email='admin@example.com'").first('id');
    assert.equal(await proves(cookie(await r.call('/test/password', { method: 'POST', input: { operatorId: admin } }))), true);
    const as = opaqueToken();
    await update(`INSERT INTO oa_tokens(id,token_hash,kind,operator_id,operator_version,return_to,created_at,expires_at) SELECT ?,?,'magic',id,version,'/app',?,? FROM oa_operators WHERE id=?`,
      crypto.randomUUID(), await hashToken(SECRET, 'link', as), now, now + 60000, admin);
    const written = cookie(await r.call('/auth/confirm', { method: 'POST', input: { token: as } }));
    assert.equal((await r.call('/auth/session', { cookie: written })).status, 200);
    assert.equal(await proves(written), false, '`rer signin --as` is a link nobody was mailed');

    // Used once, and wrong in any one respect: no session at all.
    await refused(opened.g.begin(issuer, undefined, opened.signed));
    await refused(opened.g.complete(opened.proof, undefined, opened.signed));
    for (const claims of [{ age: 61 }, { age: -60 }, { life: 61 }, { life: 0 }, { sub: 'another-owner' }, { sub: owner }, { installationId: 'installation-2' },
      { aud: 'https://other.test' }, { iss: 'https://other.test' }, { jti: opened.g.id }, { v: 2 }, { email: 'owner@example.com' },
      { typ: 'rer-owner-claim+jwt' }, { by: 'business-2' }, { key: stranger.privateKey }]) {
      const g = await mint();
      await refused(g.begin(issuer, undefined, { signed: await sign(g, claims) }));
      const page = await g.begin();
      await refused(g.complete(cookie(page), undefined, { signed: await sign(g, claims) }));
    }
    const g = await mint();
    for (const signed of ['', 'x', `${await sign(g)}x`, (await sign(g)).replace(/\.[^.]*$/, '.')]) await refused(g.begin(issuer, undefined, { signed }));
    await refused(form(start, { token: g.token, signed: await sign(g), proven: '1' }, issuer));

    // It ends with the link, the key, the owner and the session.
    const endsWhile = async (change, restore) => {
      await db.prepare(change).run();
      assert.equal(await proves(opened.session), false, change);
      assert.equal(await offered(), null, change);
      await refused((async () => { const next = await mint(); return next.begin(issuer, undefined, { signed: await sign(next) }); })());
      await db.prepare(restore).run();
      assert.equal(await proves(opened.session), true, restore);
    };
    await endsWhile('UPDATE bs_settings SET stopped=1', 'UPDATE bs_settings SET stopped=0');
    await endsWhile(`INSERT INTO ik_door_revoked_keys VALUES('${doorKey}','${kid}')`, 'DELETE FROM ik_door_revoked_keys');
    await db.prepare('ALTER TABLE ik_door_revoked_keys RENAME TO kept_keys').run();
    assert.equal(await businessOpenProof({ db, trust }).available(), true, 'an app without a table of revoked keys');
    await db.prepare('ALTER TABLE kept_keys RENAME TO ik_door_revoked_keys').run();
    await endsWhile("UPDATE bs_settings SET document=json_set(document,'$.sub','installation-2')", `UPDATE bs_settings SET document=json_set(document,'$.sub','${installationId}')`);
    await db.prepare("UPDATE bs_settings SET owner_id='next-owner'").run();
    assert.equal(await proves(opened.session), false, 'the Business names another owner');
    await db.prepare('UPDATE bs_settings SET owner_id=?').bind(ownerId).run();
    await db.prepare("UPDATE oa_bootstrap SET claim_id='another-operator'").run();
    assert.equal(await proves(opened.session), false, 'the app has another claimed owner');
    await db.prepare('UPDATE oa_bootstrap SET claim_id=?').bind(owner).run();
    const second = (await open()).session;
    const left = await r.call('/auth/signout', { method: 'POST', cookie: second, input: {} });
    assert.equal(left.status, 204);
    assert.deepEqual(left.headers.getSetCookie().map(value => [value.split('=')[0], /=; .*Max-Age=0/.test(value)]),
      [['__Host-operator_session', true], ['__Host-business-open-proof', true]], 'the browser drops the session and the statement');
    assert.equal(await proves(second), false);
    await db.prepare('UPDATE oa_operators SET version=version+1 WHERE id=?').bind(owner).run();
    assert.equal(await proves(opened.session), false);
  } finally { await r.close(); }
}
