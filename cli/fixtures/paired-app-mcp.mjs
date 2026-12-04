import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const seed = 'uptime';
const installation = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const scopes = ['monitors:read', 'events:read'];
const version = '2025-11-25';
const accessCode = 'seed_token_unavailable';
const insufficientScope = { code: -32000, message: 'Insufficient scope', data: { code: 'insufficient_scope' } };

export async function pairedAppMcpChecks(t, { cwd, env, entry, stateDir, business }) {
 const grants = [], accesses = [], calls = [], lookups = [];
 const tool = {
  name: 'uptime.monitors.list', description: 'List monitors',
  inputSchema: { type: 'object', properties: {} }, _meta: { 'com.runeditrun/scope': scopes[0] },
 };
 const listing = { tools: [tool], nextCursor: 'page-2' };
 let rejectCurrent = false, refuseHandshake = false, grantOverride;
 let reflectPrevious = false;
 const seedDoor = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { method, id, params } = JSON.parse(body);
  const grant = grants.at(-1);
  assert.equal(request.url, '/mcp');
  assert.equal(request.headers['mcp-protocol-version'], version);
  assert.ok(request.headers.authorization === 'Bearer ' + grant.access_token, 'only the app bearer reaches its door');
  calls.push({ method, params, lease: grants.length });
  if (rejectCurrent || Date.parse(grant.expires_at) <= Date.now()) {
   rejectCurrent = false;
   response.writeHead(401).end();
   return;
  }
  if (method === 'notifications/initialized') { response.writeHead(202).end(); return; }
  const rpc = (status, payload) => response.writeHead(status, { 'content-type': 'application/json' })
   .end(JSON.stringify({ jsonrpc: '2.0', id, ...payload }));
  if (method === 'initialize' && refuseHandshake) {
   refuseHandshake = false;
   return rpc(200, { error: { code: -32000, message: 'Fixture handshake refusal' } });
  }
  if (method === 'initialize') return rpc(200, { result: {
   protocolVersion: version, serverInfo: { name: 'uptime', version: '1' }, capabilities: { tools: { listChanged: true } },
  } });
  if (method === 'tools/list') return rpc(200, { result: listing });
  if (reflectPrevious) return rpc(403, { error: { ...insufficientScope, data: {
   prior: grants.at(-2).access_token, encoded: Buffer.from(grants.at(-2).access_token).toString('base64'), current: grant.access_token,
  } } });
  if (params.name === 'uptime.monitors.create') return rpc(403, { error: insufficientScope });
  return rpc(200, { result: {
   content: [{ type: 'text', text: '4 monitors' }], structuredContent: { count: 4 }, _meta: { reflected: grant.access_token },
  } });
 });
 await new Promise(resolve => seedDoor.listen(0, '127.0.0.1', resolve));
 t.after(() => new Promise(resolve => { seedDoor.closeAllConnections(); seedDoor.close(resolve); }));
 const resource = `http://127.0.0.1:${seedDoor.address().port}/mcp`;
 business.setMcpHandler(({ params: { name, arguments: args } }) => {
  if (name === 'installation.status') {
   lookups.push(args);
   return { result: { structuredContent: { installation: { id: installation, business_id: 'biz_1', settings_json: JSON.stringify({ business: { target: seed } }) } } } };
  }
  if (name !== 'app.access') return null;
  accesses.push(args);
  if (args.seed === 'unpaired') return { result: { isError: true, structuredContent: { code: accessCode, reason: 'no-linked-installation' } } };
  if (args.seed === 'ambiguous') return { error: { code: -32000, message: 'Refused', data: { code: accessCode, reason: 'ambiguous-target-installation' } } };
  assert.deepEqual(args.scopes, scopes);
  assert.equal(args.seed, seed);
  const expiresAt = Date.now() + ([300_000, 2_000, 50_000][grants.length] ?? 300_000);
  const grant = {
   access_token: `test.seed-bearer-${grants.length + 1}.signature`, token_type: 'Bearer', expires_in: 300,
   expires_at: new Date(expiresAt).toISOString(), business_id: 'biz_1', seed, installation_id: installation, scope: scopes.join(' '), resource, ...grantOverride,
  };
  grants.push(grant);
  return { result: { structuredContent: grant } };
 });
 const args = scopes.flatMap(scope => ['--scope', scope]);
 const filesBefore = (await readdir(stateDir, { recursive: true })).sort();

 function start(app) {
  const child = spawn(process.execPath, [entry, 'business', 'app', 'mcp', '--app', app, ...args],
   { cwd, env, stdio: 'pipe', signal: AbortSignal.timeout(25_000) });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let id = 0;
  return {
   async rpc(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const { value } = await lines.next();
    assert.ok(value, 'expected one MCP reply on stdout');
    assert.ok(grants.every(grant => !value.includes(grant.access_token)), 'stdout omits all app bearers');
    const response = JSON.parse(value);
    assert.equal(response.id, id);
    return response;
   },
   async close() {
    child.stdin.end();
    assert.deepEqual(await closed, [0, null]);
    assert.ok(grants.every(grant => !stderr.includes(grant.access_token)), 'stderr omits all app bearers');
    return stderr;
   },
  };
 }

 const app = start(seed);
 assert.deepEqual((await app.rpc('initialize', { protocolVersion: version })).result,
  { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'uptime', version: '1' } });
 assert.deepEqual((await app.rpc('tools/list', { cursor: 'page-1' })).result, listing);
 assert.deepEqual(calls.at(-1), { method: 'tools/list', params: { cursor: 'page-1' }, lease: 1 });
 assert.deepEqual(accesses, [{ seed, scopes }]);

 // A revoked bearer gets a single retry. Let its replacement expire while the same local server is idle.
 rejectCurrent = true;
 assert.deepEqual((await app.rpc('tools/list')).result, listing);
 assert.deepEqual(calls.slice(-2).map(call => call.lease), [1, 2]);
 await delay(Math.max(0, Date.parse(grants[1].expires_at) - Date.now()) + 30);
 const params = { name: tool.name, arguments: {}, _meta: { traceparent: 'test-trace' } };
 const call = await app.rpc('tools/call', params);
 assert.deepEqual(call.result, { content: [{ type: 'text', text: '4 monitors' }], structuredContent: { count: 4 }, _meta: { reflected: '[credential]' } });
 assert.deepEqual(calls.at(-1), { method: 'tools/call', params, lease: 3 });
 assert.ok(Date.parse(grants[2].expires_at) > Date.now(), 'the third bearer is still live');
 assert.deepEqual((await app.rpc('tools/list')).result, listing);
 assert.equal(calls.at(-1).lease, 4, 'refreshes before expiry as well');
 assert.deepEqual((await app.rpc('tools/call', { name: 'uptime.monitors.create', arguments: {} })).error, insufficientScope);
 reflectPrevious = true;
 const denied = await app.rpc('tools/call', { name: 'uptime.monitors.create', arguments: {} });
 assert.ok(Date.parse(grants[2].expires_at) > Date.now(), 'the reflected prior bearer is still live');
 assert.deepEqual(denied.error.data, { prior: '[credential]', encoded: '[credential]', current: '[credential]' });
 reflectPrevious = false;
 assert.deepEqual(accesses.slice(1), Array.from({ length: 3 }, () => ({ installation_id: installation, seed, scopes })));
 assert.equal(await app.close(), '');

 const byId = start(installation);
 assert.equal((await byId.rpc('initialize')).result.serverInfo.name, 'uptime');
 assert.deepEqual(lookups, [{ installation_id: installation }]);
 assert.deepEqual(accesses.at(-1), { installation_id: installation, seed, scopes });
 assert.equal(await byId.close(), '');

 const unpaired = start('unpaired');
 const refused = await unpaired.rpc('initialize');
 assert.match(refused.error.message, /pairing.*seed_token_unavailable.*app\.pair/);
 assert.match(await unpaired.close(), /seed_token_unavailable/);
 const ambiguous = start('ambiguous');
 assert.match((await ambiguous.rpc('initialize')).error.message, /--installation-id/);
 assert.match(await ambiguous.close(), /--installation-id/);

 for (const target of [seed, installation]) {
  const retry = start(target);
  refuseHandshake = true;
  assert.match((await retry.rpc('initialize')).error.message, /did not initialize/);
  const initialCalls = calls.length;
  grantOverride = target === seed ? { installation_id: 'other-installation' } : { resource: resource.replace('127.0.0.1', 'localhost') };
  const changed = await retry.rpc('tools/list');
  assert.match(changed.error.message, target === seed ? /invalid access/ : /address changed/);
  assert.equal(accesses.at(-1).installation_id, installation);
  assert.equal(calls.length, initialCalls, 'a changed target receives no request');
  grantOverride = undefined;
  assert.deepEqual((await retry.rpc('tools/list')).result, listing);
  assert.equal(accesses.at(-1).installation_id, installation);
  await retry.close();
 }
 await installationDiagnosticChecks(business, start);
 assert.deepEqual((await readdir(stateDir, { recursive: true })).sort(), filesBefore, 'paired app MCP adds no credential files');
}

async function installationDiagnosticChecks(business, start) {
 const row = { id: installation, business_id: 'biz_1', settings_json: '{}' };
 const status = (fields, result = {}) => ({ result: { structuredContent: { installation: { ...row, ...fields } }, ...result } });
 const detail = `private fixture detail ${business.credential}`;
 const pairedSettings = JSON.stringify({ business: { target: seed } });
 const cases = [
  ['unpaired', status({})],
  ['RPC refusal', { error: { code: -32000, message: detail } }],
  ['tool refusal', status({ settings_json: pairedSettings }, { isError: true, content: [{ type: 'text', text: detail }] })],
  ['HTTP refusal', { httpError: { status: 403, body: { error: detail } } }],
  ['other Business', status({ business_id: 'biz_2', settings_json: pairedSettings })],
  ['other installation', status({ id: 'other-installation', settings_json: pairedSettings })],
 ];
 for (const [scenario, reply] of cases) {
  const requests = [];
  business.setMcpHandler(({ params }) => { requests.push(params); return reply; });
  const bridge = start(installation);
  const rpc = await bridge.rpc('initialize');
  const stderr = await bridge.close();
  const output = JSON.stringify(rpc) + stderr;
  assert.ok(!output.includes('private fixture detail') && !output.includes(business.credential), scenario);
  assert.equal(rpc.error.code, -32000, scenario);
  assert.equal(stderr, rpc.error.message + '\n', scenario);
  if (scenario === 'unpaired') {
   assert.match(stderr, /seed_token_unavailable/);
   assert.match(stderr, /call installations\.list.*installation_id.*app ID.*call app\.pair.*deploy.*trust configuration.*call app\.verify_owner/i);
   assert.ok(stderr.includes(installation));
  } else {
   assert.match(stderr, /installation\.status.*check.*access/i, scenario);
   assert.doesNotMatch(stderr, /seed_token_unavailable|app\.pair/, scenario);
  }
  assert.deepEqual(requests, [{ name: 'installation.status', arguments: { installation_id: installation } }], scenario);
 }
}
