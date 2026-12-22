import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';
import { saveState, credentialHandle } from './business/state.mjs';
import { createCredentialStore } from './business/keychain.mjs';

// Cloudflare's Turnstile widget API, as the account the fixture models answers it; `allowed` is the token's permission.
function widgetApi(accountId) {
 const widgets = [], api = { allowed: false, widgets };
 const ok = (result, info) => Response.json({ success: true, errors: [], result, ...(info ? { result_info: info } : {}) });
 api.fetch = (url, init = {}) => {
  const path = url.pathname.slice(`/client/v4/accounts/${accountId}/challenges/widgets`.length), method = init.method ?? 'GET';
  if (!api.allowed) return Response.json({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, { status: 403 });
  if (!path && method === 'GET') return ok(widgets.map(({ secret, ...row }) => row), { page: 1, per_page: 25, count: widgets.length, total_count: widgets.length });
  if (!path && method === 'POST') { const body = JSON.parse(init.body), row = { ...body, sitekey: `0x4AAAAAAA${widgets.length}`, secret: `0x4AAAAAAAsecret-${widgets.length}-${'s'.repeat(20)}` }; widgets.push(row); return ok(row); }
  const row = widgets.find(item => `/${item.sitekey}` === path);
  if (row && method === 'GET') return ok(row);
  if (row && method === 'PUT') { Object.assign(row, JSON.parse(init.body)); return ok(row); }
  return Response.json({ success: false, errors: [{ code: 10404, message: 'not found' }] }, { status: 404 });
 };
 return api;
}

// The platform at the network edge: its turnstile.widget makes the widget server-side and writes only the secret to the
// named Worker, with one secret PUT, then answers the site key.
function businessDoor({ provider, refuse }) {
 const calls = [];
 const rpc = (id, result) => Response.json({ jsonrpc: '2.0', id, result });
 const fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (url.pathname === '/api/business/executors/token') return Response.json({ access_token: 'bz_task_' + 'a'.repeat(43), token_type: 'Bearer', audience: `${url.origin}/api/business/mcp`, task_id: null, expires_in: 300, expires_at: new Date(Date.now() + 300_000).toISOString() });
  if (body.method === 'initialize') return rpc(body.id, { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'business' } });
  if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
  calls.push(body.params);
  if (body.params.name !== 'turnstile.widget') return rpc(body.id, { isError: true, structuredContent: { message: 'unexpected tool' } });
  if (refuse.now) return rpc(body.id, { isError: true, structuredContent: { status: 'refused', code: 'business_turnstile_scope_missing', message: 'Turnstile needs the owner to reconnect Cloudflare.', reconnect_url: `${url.origin}/api/auth/cloudflare/start` } });
  const { worker, secret_binding } = body.params.arguments;
  await provider.fetch(`https://api.cloudflare.com/client/v4/accounts/${provider.accountId}/workers/scripts/${worker}/secrets`, { method: 'PUT', headers: { Authorization: `Bearer ${provider.token}` }, body: JSON.stringify({ name: secret_binding, text: 'platform-written-' + 'p'.repeat(24), type: 'secret_text' }) });
  if (refuse.lost) return new Response(null, { status: 502 });
  return rpc(body.id, { isError: false, structuredContent: { sitekey: '0x4AAAAAAAbusiness', domains: [`${worker}.fixture-account.workers.dev`] } });
 };
 return { calls, fetch };
}

test('rer deploy makes the Turnstile widget a seed declares for its form, through the Business under a grant or with the person\'s token, and names the one missing thing when it cannot', async t => {
 const keys = ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET'];
 const f = await deployProviderFixture(t, { secrets: keys.map(name => ({ binding: name, environment: name, optional: true })), turnstile: { siteKey: keys[0], secret: keys[1] } });
 const home = await mkdtemp(join(tmpdir(), 'rer-turnstile-'));
 t.after(() => rm(home, { recursive: true, force: true }));
 await mkdir(join(home, 'credentials'), { mode: 0o700 });
 Object.assign(process.env, { RER_BUSINESS_STATE_DIR: join(home, 'state'), RER_BUSINESS_CREDENTIAL_DIR: join(home, 'credentials') });
 for (const name of [...keys, 'RER_BUSINESS_GRANT']) delete process.env[name];
 const origin = 'https://business.example.test', refuse = { now: true }, door = businessDoor({ provider: f.provider, refuse }), widgets = widgetApi(f.provider.accountId);
 globalThis.fetch.mock.mockImplementation((input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === origin) return door.fetch(url, init);
  if (url.pathname.includes('/challenges/widgets')) return widgets.fetch(url, init);
  return f.provider.fetch(input, init);
 });
 const output = [];
 for (const stream of [process.stdout, process.stderr]) t.mock.method(stream, 'write', chunk => { output.push(String(chunk)); return true; });
 const deploy = async (...flags) => { output.length = 0; const code = await f.run(...flags); return { code, text: output.join('') }; };
 const held = () => Object.fromEntries(f.provider.state.secrets.map(({ name, value }) => [name, value]));

 // Under a Business grant the Business makes it. While it refuses, the deploy stands and says the one thing missing.
 await saveState({ version: 1, credentialVersion: 2, origin, businessId: 'biz_1', executorId: 'exe_1', vendorHandles: [], awakeConsent: false });
 await createCredentialStore().set(credentialHandle(origin, 'biz_1'), 'bz_device_' + 'd'.repeat(43));
 process.env.RER_BUSINESS_GRANT = 'grant-1';
 const refused = await deploy();
 assert.equal(refused.code, 0, refused.text);
 assert.match(refused.text, /Not done: the form bot check\. The Business refused turnstile\.widget: Turnstile needs the owner to reconnect Cloudflare \(https:\/\/business\.example\.test\/api\/auth\/cloudflare\/start\)/);
 assert.ok(!keys.some(name => name in held()));
 assert.match(refused.text, /Optional secrets not set: TURNSTILE_SITE_KEY, TURNSTILE_SECRET/);
 // Once it answers, the Worker holds the secret the Business wrote and the site key it answered, and rer owns that version.
 refuse.now = false;
 const business = await deploy();
 assert.equal(business.code, 0, business.text);
 assert.deepEqual(door.calls.at(-1), { name: 'turnstile.widget', arguments: { worker: 'fixture-production', secret_binding: 'TURNSTILE_SECRET' } });
 assert.equal(held().TURNSTILE_SITE_KEY, '0x4AAAAAAAbusiness');
 assert.ok(held().TURNSTILE_SECRET.startsWith('platform-written-'));
 assert.match(business.text, /your Business made a Cloudflare Turnstile widget/);
 assert.doesNotMatch(business.text, /Optional secrets not set/);
 const kept = await deploy();
 assert.equal(kept.code, 0, kept.text);
 assert.equal(door.calls.filter(call => call.name === 'turnstile.widget').length, 2);

 // With the person's own token: back to no widget, and a token without the permission is told the permission to add.
 delete process.env.RER_BUSINESS_GRANT;
 assert.equal((await deploy('--unset-secret', keys.join(','))).code, 0);
 const denied = await deploy();
 assert.equal(denied.code, 0, denied.text);
 assert.match(denied.text, /Not done: the form bot check\. Your Cloudflare API token cannot make Turnstile widgets\. Add the account permission Turnstile: Edit/);
 widgets.allowed = true;
 const made = await deploy();
 assert.equal(made.code, 0, made.text);
 assert.equal(widgets.widgets.length, 1);
 assert.deepEqual({ name: widgets.widgets[0].name, domains: widgets.widgets[0].domains }, { name: 'fixture-production', domains: ['fixture-production.fixture-account.workers.dev'] });
 assert.deepEqual([held().TURNSTILE_SITE_KEY, held().TURNSTILE_SECRET], [widgets.widgets[0].sitekey, widgets.widgets[0].secret]);
 // The widget's secret reaches only the Worker: never the output or the deploy records.
 assert.ok(!made.text.includes(widgets.widgets[0].secret));
 for (const file of await readdir(join(f.root, '.rer'), { recursive: true, withFileTypes: true })) if (file.isFile()) assert.ok(!(await readFile(join(file.parentPath, file.name), 'utf8')).includes(widgets.widgets[0].secret));
 // A redeploy keeps the widget the Worker holds.
 assert.equal((await deploy()).code, 0);
 assert.equal(widgets.widgets.length, 1);

 // A secret can appear even when the Business reply carrying the site key was lost.
 assert.equal((await deploy('--unset-secret', keys.join(','))).code, 0);
 process.env.RER_BUSINESS_GRANT = 'grant-1';
 refuse.lost = true;
 const before = door.calls.length, lost = await deploy();
 assert.equal(door.calls.length, before + 1);
 assert.equal(lost.code, 0);
 assert.ok(held().TURNSTILE_SECRET.startsWith('platform-written-'));
 assert.equal(held().TURNSTILE_SITE_KEY, undefined);
 assert.match(lost.text, /unconfirmed/i);
 assert.doesNotMatch(lost.text, /run .*deploy.* again|platform-written-/i);
});
