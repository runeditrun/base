import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { seedVerifier } from './app-token.mjs';
import { openAppBridge, installationDiagnosticChecks } from './paired-app-client.mjs';
import { brokerFixture } from './app-broker.mjs';
import { readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const seed = 'uptime';
const installation = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const scopes = ['monitors:read', 'events:read'];
const version = '2025-11-25';
const accessCode = 'seed_token_unavailable';
const insufficientScope = { code: -32000, message: 'Insufficient scope', data: { code: 'insufficient_scope' } };

export async function pairedAppMcpChecks(t, { cwd, env, entry, stateDir, business, exported = false }) {
 const grants = [], accesses = [], calls = [], lookups = [];
 const proof = randomBytes(32).toString('hex'), consent = randomUUID();
 const broker = await brokerFixture(t, cwd, business, proof, exported);
 const marker = 'private-issuer-' + randomUUID();
 const clientEnv = { ...env, RER_APP_BROKER_SOCKET: broker.path, RER_BUSINESS_STATE_DIR: cwd + '/never-paired' };
 const clean = text => ![proof, business.credential, marker, ...grants.map(g => g.access_token)].some(secret =>
  [secret, Buffer.from(secret).toString('base64')].some(value => text.includes(value)));
 const tool = {
  name: 'uptime.monitors.list', description: 'List monitors',
  inputSchema: { type: 'object', properties: {} }, _meta: { 'com.runeditrun/scope': scopes[0] },
 };
 const listing = { tools: [tool], nextCursor: 'page-2' };
 let rejectCurrent = false, refuseHandshake = false, metaOverride, grantOverride, issuerStatus = 201;
 let reflectPrevious = false, consentRevoked = false, signedId;
 const admissions = [];
 const verifier = await seedVerifier(business.origin, installation, 'biz_1');
 const seedDoor = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { method, id, params } = JSON.parse(body);
  const grant = grants.at(-1);
  assert.equal(request.url, '/mcp');
  assert.ok(!request.headers['x-rer-app-broker']);
  assert.equal(request.headers['mcp-protocol-version'], version);
  assert.ok(request.headers.authorization === 'Bearer ' + grant.access_token, 'only the app bearer reaches its door');
  calls.push({ method, params, lease: grants.length });
  const principal = await verifier.verify(resource, request.headers.authorization);
  admissions.push(Boolean(principal));
  if (rejectCurrent || !principal) {
   rejectCurrent = false;
   response.writeHead(401).end();
   return;
  }
  assert.deepEqual([principal.agent.id, principal.consent, principal.scopes], ['exe_1', consent, scopes]);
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
   expired: Buffer.from(grants[1].access_token).toString('base64url'), prior: grants.at(-2).access_token, encoded: Buffer.from(grants.at(-2).access_token).toString('base64'), current: grant.access_token,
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
  const metadata = { status: 'broker_required', business_id: 'biz_1', seed, installation_id: installation, resource,
   scopes, consent_id: consent, ...metaOverride };
  return { result: { structuredContent: metadata, content: [{ type: 'text', text: JSON.stringify(metadata) }] } };
 });
 const request = { business_id: 'biz_1', seed, installation_id: installation, resource, scopes, consent_id: consent };
 business.setIssuer(async ({ method, bearer, proof: header, args }) => {
  assert.equal(method, 'POST');
  if (bearer !== 'Bearer ' + business.credential) return { status: 401, value: { code: 'device_required' } };
  if (header !== proof) return { status: 403, value: { code: 'app_broker_required', message: marker } };
  assert.deepEqual(args, request);
  if (consentRevoked) return { status: 403, value: { code: 'app_consent_required' } };
  const seconds = [300, 2, 50][grants.length] ?? 300;
  const grant = {
   ...await verifier.sign(request, seconds, signedId), consent_id: consent,
   business_id: 'biz_1', seed, installation_id: installation, scope: scopes.join(' '), resource, marker, ...grantOverride,
  };
  grants.push(grant);
  return { status: issuerStatus, value: grant };
 });
 const noProof = await fetch(business.origin + '/api/business/executors/app-token', { method: 'POST',
  headers: { Authorization: 'Bearer ' + business.credential }, body: JSON.stringify(request) });
 assert.equal(noProof.status, 403);
 assert.equal((await noProof.json()).code, 'app_broker_required');
 const noDevice = await fetch(business.origin + '/api/business/executors/app-token', { method: 'POST',
  headers: { 'X-RER-App-Broker': proof }, body: JSON.stringify(request) });
 assert.equal(noDevice.status, 401);
 const args = scopes.flatMap(scope => ['--scope', scope]);
 const filesBefore = (await readdir(stateDir, { recursive: true })).sort();

 const start = app => openAppBridge(t, { app, entry, args, cwd, clientEnv, clean });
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
 assert.deepEqual(denied.error.data, { expired: '[credential]', prior: '[credential]', encoded: '[credential]', current: '[credential]' });
 reflectPrevious = false;
 assert.deepEqual(accesses.slice(1), Array.from({ length: 3 }, () => ({ installation_id: installation, seed, scopes })));
 consentRevoked = true;
 rejectCurrent = true;
 const beforeRevocation = { calls: calls.length, grants: grants.length };
 const revoked = await app.rpc('tools/list');
 assert.match(revoked.error.message, /private app exchange .*403/);
 assert.equal(calls.length, beforeRevocation.calls + 1, 'the revoked bearer is refused without a replacement seed request');
 assert.equal(grants.length, beforeRevocation.grants, 'lasting metadata cannot replace revoked consent');
 consentRevoked = false;
 assert.equal(await app.close(), revoked.error.message + '\n');

 metaOverride = { consent_expires_at: new Date(Date.now() + 600_000).toISOString() };
 const byId = start(installation);
 assert.equal((await byId.rpc('initialize')).result.serverInfo.name, 'uptime');
 assert.deepEqual(lookups, [{ installation_id: installation }]);
 assert.deepEqual(accesses.at(-1), { installation_id: installation, seed, scopes });
 assert.equal(await byId.close(), '');
 const beforeInvalidExpiry = { calls: calls.length, grants: grants.length };
 for (const consent_expires_at of [new Date(Date.now() - 1000).toISOString(), 'invalid', null]) {
  metaOverride = { consent_expires_at };
  const invalid = start(seed);
  const { error } = await invalid.rpc('initialize');
  assert.equal(error.code, -32000);
  assert.match(error.message, /invalid access metadata/);
  await invalid.close();
 }
 assert.equal(grants.length, beforeInvalidExpiry.grants, 'invalid consent expiry is refused before the private exchange');
 assert.equal(calls.length, beforeInvalidExpiry.calls);
 metaOverride = { consent_expires_at: new Date(Date.now() + 60_000).toISOString() };
 const beyondConsent = start(seed);
 assert.match((await beyondConsent.rpc('initialize')).error.message, /invalid access for the paired app/);
 assert.equal(calls.length, beforeInvalidExpiry.calls, 'a bearer outliving a timed consent stays at the broker');
 await beyondConsent.close();
 metaOverride = undefined;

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
  metaOverride = target === seed ? { installation_id: 'other-installation' } : { resource: resource.replace('127.0.0.1', 'localhost') };
  const changed = await retry.rpc('tools/list');
  assert.match(changed.error.message, target === seed ? /invalid access/ : /address changed/);
  assert.equal(accesses.at(-1).installation_id, installation);
  assert.equal(calls.length, initialCalls, 'a changed target receives no request');
  metaOverride = undefined;
  assert.deepEqual((await retry.rpc('tools/list')).result, listing);
  assert.equal(accesses.at(-1).installation_id, installation);
  await retry.close();
 }
 signedId = randomUUID();
 const sibling = start(seed);
 const priorAdmissions = admissions.length;
 assert.match((await sibling.rpc('initialize')).error.message, /app refused its bearer .*401/);
 await sibling.close();
 assert.deepEqual(admissions.slice(priorAdmissions), [false, false], 'seed refused both signed sibling-installation tokens');
 signedId = undefined;
 const before = calls.length;
 broker.useProof(randomBytes(32).toString('hex'));
 const unauthorized = start(seed);
 assert.match((await unauthorized.rpc('initialize')).error.message, /private app exchange .*403/);
 await unauthorized.close();
 broker.useProof(proof);
 for (const override of [{ installation_id: randomUUID() }, { resource: resource + '/' }, { consent_id: randomUUID() }, { expires_in: 301 }]) {
  grantOverride = override;
  const invalid = start(seed);
  assert.match((await invalid.rpc('initialize')).error.message, /invalid access/);
  await invalid.close();
 }
 grantOverride = undefined;
 issuerStatus = 200;
 const unexpected = start(seed);
 assert.match((await unexpected.rpc('initialize')).error.message, /private app exchange .*200/);
 await unexpected.close();
 assert.equal(calls.length, before, 'no seed request followed a refused or invalid private exchange');
 await installationDiagnosticChecks(business, start, seed, installation);
 assert.deepEqual((await readdir(stateDir, { recursive: true })).sort(), filesBefore, 'paired app MCP adds no credential files');
}
