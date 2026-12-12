import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { D1 } from '../../modules/container/adapters/d1.mjs';
import { createAuthHandler, createOperatorAuth } from '../../modules/operator-auth/index.mjs';
import { withDevIdentity } from '../../modules/operator-auth/dev/index.mjs';
import { createRedaction } from '../../onboarding/redaction.mjs';

const origin = 'http://127.0.0.1:8787', host = new URL(origin).host;
const secret = () => randomBytes(32).toString('base64url');

// Run the served script with just the browser boundary supplied. Observe its
// first navigation, never a subsequent manual visit to the signed-in page.
async function open(link, request) {
 const url = new URL(link);
 const page = await request(url.pathname + url.search);
 assert.equal(page.status, 200);
 const script = (await page.text()).match(/<script>([^]*?)<\/script>/)[1];
 const hash = createHash('sha256').update(script).digest('base64');
 assert.ok(page.headers.get('content-security-policy').includes(`'sha256-${hash}'`));
 const done = Promise.withResolvers();
 let response;
 runInNewContext(script, {
  URLSearchParams, addEventListener() {},
  location: { pathname: url.pathname, search: url.search, hash: url.hash, replace: done.resolve },
  history: { replaceState(_state, _title, path) { url.href = new URL(path, url); } },
  document: { querySelector: () => ({ insertAdjacentHTML: () => done.resolve(null) }) },
  async fetch(path, init) {
   try {
    assert.ok(!url.hash);
    assert.equal(init.credentials, 'same-origin');
    response = await request(path, init);
    return response;
   } catch (error) { done.reject(error); return Response.error(); }
  },
 });
 return { destination: await done.promise, response };
}

export async function checkNativeOpen(t, root, state, demo) {
 const { nativeOwnerEntry } = await import(join(root, 'cli/native-owner-entry.mjs'));
 const { openUrl, personaOpenUrl } = await import(join(root, 'cli/dev-identity.mjs'));
 const directory = join(state, 'v3/d1/miniflare-D1DatabaseObject');
 await mkdir(directory, { recursive: true });
 const db = new D1(join(directory, 'owner.sqlite'));
 const config = { origin, local: true, OWNER_EMAIL: 'owner@example.test', SESSION_SECRET: secret() };
 let now = Date.now();
 const clock = () => now, devKey = secret();
 const entry = nativeOwnerEntry({ origin, state, demo, devKey, store: createRedaction(), clock });
 const auth = createOperatorAuth({ db, config, clock, clientIp: () => '127.0.0.1' });
 const handle = createAuthHandler(auth);
 const worker = withDevIdentity({ fetch: handle }, { config: () => config });
 const env = { DB: db, AUTH_ORIGIN: origin, AUTH_LOCAL: 'true', RER_DEV_KEY: devKey };
 let seedLocation, seedStatus, omitCookie, invalidateOwner, workerPages = 0;
 // Only the seed's network response varies. The real owner grant must
 // reach operator-auth and be consumed before a redirect can be supplied.
 const network = t.mock.method(globalThis, 'fetch', async (url, init) => {
  assert.equal(url, origin + '/auth/owner-signin');
  assert.equal(init.redirect, 'manual');
  if (invalidateOwner) await db.exec('UPDATE oa_operators SET version=version+1');
  const response = await handle(new Request(url, { ...init, headers: { ...Object.fromEntries(init.headers), host } }));
  if (invalidateOwner) { assert.equal(response.status, 400); return response; }
  assert.equal(response.status, 303);
  const headers = response.headers;
  if (seedLocation === null) headers.delete('location');
  else if (typeof seedLocation === 'function') headers.set('location', seedLocation(JSON.parse(init.body).token));
  else if (seedLocation !== undefined) headers.set('location', seedLocation);
  if (omitCookie) headers.delete('set-cookie');
  else headers.append('set-cookie', 'onboarding=complete; HttpOnly; Path=/');
  return new Response(null, { status: seedStatus ?? 303, headers });
 });
 async function request(path, { method = 'GET', body, headers = {} } = {}) {
  const req = Object.assign(body ? [body] : [], { url: path, method, headers: { host, origin, ...headers } });
  let response;
  const res = {
   writeHead(status, fields) {
    const headers = new Headers();
    for (const [key, values] of Object.entries(fields)) for (const value of [values].flat()) headers.append(key, value);
    response = { status, headers };
   },
   end(bytes) { response = new Response(bytes?.length ? bytes : null, response); },
  };
  if (await entry.handle(req, res)) return response;
  return devRequest(path, { method, headers: req.headers, body });
 }
 function devRequest(path, { method = 'GET', headers = {}, body } = {}) {
  if (method === 'GET') workerPages++;
  return worker.fetch(new Request(origin + path, { method, headers: { host, origin, ...headers }, body }), env);
 }
 async function refused(link, client = request) {
  const { response, destination } = await open(link, client);
  assert.equal(response.status, 403);
  assert.ok(!response.headers.has('set-cookie') && !response.headers.has('location'));
  assert.ok(destination === null);
 }
 try {
  for (const name of ['operator-auth', 'owner-signin']) {
   await db.exec(await readFile(new URL('../../modules/operator-auth/accounts/schema/' + name + '.sql', import.meta.url), 'utf8'));
  }
  await db.exec("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('owner','owner@example.test','Owner','owner','active',1)");
  const issued = entry.issue();
  for (const headers of [{ origin: 'https://other.example' }, { origin: '' }, { 'sec-fetch-site': 'cross-site' }, { host: 'other.example' }]) {
   await refused(issued, (path, init) => request(path, init && { ...init, headers: { ...init.headers, ...headers } }));
  }
  assert.equal(network.mock.callCount(), 0);
  const first = await open(issued, request);
  assert.equal(first.response.status, 204);
  const cookies = first.response.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  const session = await auth.getSession(new Request(origin + '/auth/session', { headers: { host, cookie: cookies[0].split(';')[0] } }));
  assert.equal(session.kind, 'native');
  assert.equal(first.destination, '/app', demo ? 'demo' : 'preview');
  await refused(issued);
  assert.equal(network.mock.callCount(), 1);
  for (const path of ['/setup', '/projects/42?tab=unread%20messages', '/factor?returnTo=%2Fwork', '/']) {
   seedLocation = path.startsWith('/projects') ? origin + path : path;
   const result = await open(entry.issue() + '&next=%2Fwrong&as=wrong', request);
   assert.equal(result.destination, path);
  }
  for (seedLocation of [null, 'invalid', '//other.example', origin + '//other.example', 'https://other.example/', '/<bad>',
   '/\\other', '/%255cother', '/%2fother', '/%252525252fother', '/%0d', '/?q=%250a', '/%zz',
   '/..//other', '/a/%2e%2e//other', '/%252e%252e%252f%252fother', token => '/?token=' + token]) {
   await refused(entry.issue());
  }
  seedLocation = '/signin';
  omitCookie = true;
  await refused(entry.issue());
  omitCookie = false;
  seedStatus = 302;
  await refused(entry.issue());
  seedStatus = undefined;
  invalidateOwner = true;
  await refused(entry.issue());
  const expired = entry.issue();
  now += 24 * 60 * 60 * 1000;
  const before = network.mock.callCount();
  await refused(expired);
  assert.equal(network.mock.callCount(), before);
  assert.equal(workerPages, 0, 'native links must work even with an older Worker gate');

  const dev = openUrl(origin, devKey, { path: '/__dev/key', as: 'owner' });
  const ordinary = await open(dev, demo ? request : devRequest);
  assert.equal(ordinary.destination, '/auth/dev/enter?as=owner');
  assert.equal(workerPages, 1);
  const persona = await personaOpenUrl(origin, devKey, { as: 'owner', email: config.OWNER_EMAIL });
  const scoped = await open(persona + '&next=%2Fwrong', devRequest);
  assert.equal(scoped.destination, '/app');
  assert.equal(network.mock.callCount(), before);
 } finally {
  network.mock.restore();
  await entry.close();
  await db.close();
 }
}
