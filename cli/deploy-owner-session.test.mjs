import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { linkDependencies } from './dependencies.mjs';
import { CALLBACK } from '../modules/dependencies/protocol.mjs';
import { claimHostedOwner } from './deploy-owner.mjs';
import { runtime, ORIGIN, SETUP } from '../modules/operator-auth/identity/oidc/tests/fake-runtime.mjs';

test('deploy claims leave no live session, normal sign-in works, and browser claims still sign in', async t => {
 for (const native of [false, true]) await t.test(native ? 'native accounts' : 'Base accounts', async t => {
  const fresh = async () => {
   const r = await runtime(t, { providers: [], fakes: [], ...(native ? { native: { bootstrap: true } } : {}) });
   if (native) await r.db.prepare('DELETE FROM people').run();
   return r;
  };
  const r = await fresh(), table = native ? 'sessions' : 'oa_sessions';
  const live = async app => (await app.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE revoked_at IS NULL AND expires_at>?`).bind(Date.now()).first()).n;
  let bootstrapCookie, refuseSignout = false, app = r;
  const claim = (more = {}) => claimHostedOwner({
   hook: {}, declaration: { secrets: [{ binding: 'SETUP_TOKEN', environment: 'SETUP_TOKEN' }] },
   deployed: { origin: ORIGIN }, env: { SETUP_TOKEN: SETUP }, addSecret() {}, ...more,
   fetch: async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, ORIGIN);
    if (refuseSignout && url.pathname === '/auth/signout') return new Response(null, { status: 503 });
    const headers = new Headers(init.headers);
    const response = await app.call(url.pathname, { method: init.method, input: JSON.parse(init.body), cookie: headers.get('cookie'), headers: { Origin: headers.get('origin') } });
    if (url.pathname === '/auth/bootstrap') bootstrapCookie = app.session(response);
    return response;
   },
  });
  assert.equal(await claim(), 'claimed');
  assert.equal(await live(r), 0, 'rer must retire the session returned by the actual bootstrap route');
  assert.equal((await r.call('/auth/session', { cookie: bootstrapCookie })).status, 401);
  assert.equal(await claim(), 'kept', 'a repeated deploy preserves the claimed owner');
  assert.equal(await live(r), 0);
  assert.equal((await r.call('/auth/magic-link', { method: 'POST', input: { email: 'owner@example.com' } })).status, 202);
  const signedIn = await r.call('/auth/confirm', { method: 'POST', input: { token: await r.link() } });
  assert.equal(signedIn.status, 303);
  const session = await r.call('/auth/session', { cookie: r.session(signedIn) });
  assert.equal(session.status, 200);
  assert.equal((await session.json()).operator.email, 'owner@example.com');
  assert.equal(await live(r), 1, 'the owner has only the session they just signed in with');

  const browser = await fresh();
  const claimed = await browser.call('/auth/bootstrap', { method: 'POST', form: true, input: { token: SETUP, displayName: 'Morgan Lee', returnTo: '/app' } });
  assert.equal(claimed.status, 303);
  assert.equal((await browser.call('/auth/session', { cookie: browser.session(claimed) })).status, 200);
  assert.equal(await live(browser), 1, 'browser bootstrap still signs the person in');

  // A refused sign-out leaves no half state: the claim is recorded and the token
  // removed as usual, and the run says once which session is left.
  app = await fresh();
  refuseSignout = true;
  const lines = [], kit = [];
  assert.equal(await claim({ store: { report: line => lines.push(line) }, secret: async args => kit.push(['secret', ...args]), recordClaim: async outcome => kit.push(['record', outcome]) }), 'claimed');
  assert.deepEqual(kit, [['record', 'claimed'], ['secret', '--unset', 'SETUP_TOKEN']]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /POST \/auth\/signout returned HTTP 503/);
 });
 await hostedRelink(t);
});

async function hostedRelink(t) {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'rer-hosted-link-')));
 t.after(() => rm(root, { recursive:true, force:true }));
 execFileSync('git', ['init', '-q'], { cwd:root });
 const origin = 'https://app.example.test', issuer = 'https://provider.example.test';
 const dependency = { interface:'mail@1', address:'MAIL_ORIGIN', paths:[] };
 const path = join(root, 'link.json'), token = randomUUID(), cookie = 'installer=' + randomUUID();
 const now = Date.now(), body = { interface:dependency.interface, issuer };
 await writeFile(path, JSON.stringify({ ...body, origin, token, callbacks:[origin + CALLBACK], issuedAt:now, expiresAt:now+60000 }), { mode:0o600 });
 const prior = process.env.RER_LINK_TOKEN_FILE;
 const priorMap = process.env.RER_LINK_TOKEN_FILES;
 delete process.env.RER_LINK_TOKEN_FILES;
 process.env.RER_LINK_TOKEN_FILE = path;
 t.after(() => {
  if (prior === undefined) delete process.env.RER_LINK_TOKEN_FILE; else process.env.RER_LINK_TOKEN_FILE = prior;
  if (priorMap !== undefined) process.env.RER_LINK_TOKEN_FILES = priorMap;
 });
 let grantOrigin = issuer, allow = false, active = false, linked = false, signedOut = 0;
 const options = { project:{ root, setupManifest:{ dependencies:[dependency] } }, input:{ MAIL_ORIGIN:issuer }, origin,
  store:{ report() {} }, signin:async () => ({ link:grantOrigin + '/auth/owner-signin?token=' + randomUUID() }),
  fetch:async (input, init) => {
   const url = new URL(input), headers = new Headers(init.headers);
   assert.equal(init.redirect, 'manual');
   if (url.origin === issuer) {
    assert.equal(headers.has('cookie'), false);
    assert.ok(active && allow, 'provider callback requires a live app approval');
    if (url.pathname === '/.well-known/rer-provider') return Response.json({ ...body, version:1, initiate:issuer+'/link', redeem:issuer+'/redeem', deregister:issuer+'/remove' });
    assert.equal(url.pathname, '/link');
    assert.ok(JSON.parse(init.body).token === token);
    linked = true;
    return Response.json({ linked });
   }
   assert.equal(url.origin, origin);
   if (url.pathname === '/auth/dependencies/setup') return Response.json({}, { status:409 });
   if (url.pathname === '/auth/owner-signin') {
    assert.equal(active, false);
    active = true;
    return new Response(null, { status:303, headers:{ 'set-cookie':cookie } });
   }
   if (url.pathname === '/auth/dependencies/status') return Response.json({ links:[{ ...body, linked }] });
   assert.ok(active && headers.get('cookie') === cookie);
   if (url.pathname === '/auth/signout') { active = false; signedOut++; return new Response(null, { status:204 }); }
   assert.equal(url.pathname, '/auth/dependencies/relink');
   assert.deepEqual(JSON.parse(init.body), body);
   return Response.json({}, { status:allow ? 200 : 403 });
  } };
 await assert.rejects(linkDependencies(options), /does not belong to this deployment/);
 assert.equal(signedOut, 0);
 grantOrigin = origin;
 await assert.rejects(linkDependencies(options), /relink returned HTTP 403/);
 assert.equal(signedOut, 1);
 await access(path);
 allow = true;
 await linkDependencies({ ...options, appSetupToken:randomUUID() });
 assert.ok(linked && !active);
 assert.equal(signedOut, 2);
 await assert.rejects(access(path), { code:'ENOENT' });
}
