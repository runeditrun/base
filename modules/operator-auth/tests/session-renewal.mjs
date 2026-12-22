import assert from 'node:assert/strict';
import { runtime } from './runtime.mjs';
const HOUR = 3600000, DAY = 24 * HOUR;

// A person who keeps using the tool stays signed in up to a fixed end; one who
// stops is signed out after seven days. Real Worker and D1, with a moved clock.
export async function verifySessionRenewal() {
  const start = Date.UTC(2026, 0, 5, 9), options = { now: start }, r = await runtime({}, options);
  const at = async when => { options.now = when; await r.restart(); };
  const status = async cookie => (await r.call('/auth/session', { cookie })).status;
  const post = (path, input, cookie) => r.call(path, { method: 'POST', input, cookie });
  const signIn = async () => {
    assert.equal((await post('/auth/magic-link', { email: 'owner@example.com' })).status, 202);
    const response = await post('/auth/confirm', { token: (await r.link()).searchParams.get('token') });
    assert.equal(response.status, 303);
    return response.headers.get('set-cookie');
  };
  const row = async id => (await r.db).prepare('SELECT * FROM oa_sessions WHERE id=?').bind(id).first();
  const read = async cookie => (await r.call('/auth/session', { cookie })).json();
  try {
    await r.bootstrap();
    const issued = await signIn(), used = issued.split(';')[0];
    assert.match(issued, /Max-Age=2592000;/, 'the browser keeps the cookie to the fixed end');
    const unused = (await signIn()).split(';')[0], revoked = (await signIn()).split(';')[0];
    const { id } = await read(used), ended = await read(revoked);

    await at(start + HOUR / 2);
    assert.equal(await status(used), 200);
    assert.equal((await row(id)).expires_at, start + 7 * DAY, 'use within the hour writes nothing');

    await at(start + 6 * DAY);
    assert.deepEqual(await Promise.all(Array.from({ length: 8 }, () => status(used))), Array(8).fill(200));
    assert.equal((await read(used)).expiresAt, start + 13 * DAY);
    const renewed = await row(id);
    assert.equal(renewed.created_at, start, 'renewal is not a sign-in');
    assert.equal((await post('/auth/operator/role', { operatorId: renewed.operator_id, role: 'member' }, used)).status, 403, 'renewal is not a fresh proof');
    assert.equal((await post('/auth/session/revoke', { sessionId: ended.id }, used)).status, 204);
    assert.equal(await status(revoked), 401);
    assert.equal((await row(ended.id)).expires_at, start + 7 * DAY, 'a revoked session is not renewed');

    await at(start + 7 * DAY);
    assert.equal(await status(unused), 401, 'seven unused days end a session');
    for (const day of [12, 18, 24, 29]) { await at(start + day * DAY); assert.equal(await status(used), 200, `day ${day}`); }
    assert.equal((await row(id)).expires_at, start + 30 * DAY);
    await at(start + 30 * DAY);
    assert.equal(await status(used), 401, 'the fixed end counts from the sign-in');

    const last = (await signIn()).split(';')[0], operator = (await read(last)).operator.id;
    await at(start + 33 * DAY);
    await (await r.db).prepare('UPDATE oa_operators SET version=version+1 WHERE id=?').bind(operator).run();
    assert.equal(await status(last), 401, 'a changed person ends the session before any renewal');
  } finally { await r.close(); }
  // A tool that chose its own sessionSeconds keeps that fixed end.
  const fixed = { now: start }, chosen = await runtime({ sessionSeconds: 86400 }, fixed);
  try {
    const cookie = await chosen.bootstrap();
    fixed.now = start + 20 * HOUR; await chosen.restart();
    assert.equal((await chosen.call('/auth/session', { cookie })).status, 200);
    fixed.now = start + 25 * HOUR; await chosen.restart();
    assert.equal((await chosen.call('/auth/session', { cookie })).status, 401);
  } finally { await chosen.close(); }
}
