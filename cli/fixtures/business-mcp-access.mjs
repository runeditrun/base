import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';

export async function businessMcpAccessChecks(business, run) {
 const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
 const signed = [part({ alg: 'ES256', typ: 'at+jwt', kid: 'fixture' }), part({ sub: 'fixture' }), randomBytes(64).toString('base64url')].join('.');
 const rpc = (method, params) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n';
 const tool = { name: 'read_handover', description: 'Read the handover' };
 const args = { seed: 'uptime', scopes: ['monitors:read'] };
 const meta = { status: 'broker_required', business_id: 'biz_1', ...args, installation_id: randomUUID(),
  resource: 'https://uptime.example/mcp', consent_id: randomUUID(), consent_expires_at: new Date(Date.now() + 300_000).toISOString() };
 const marker = 'private-' + randomUUID();
 let legacy = false;
 const issued = () => business.seen.filter(call => call.url === '/api/business/executors/app-token').length;
 const before = issued();
 const clean = text => ![marker, signed, business.credential].some(secret => text.includes(secret));
 business.setMcpHandler(({ method, params }) => {
  if (method === 'tools/list') return { result: { tools: [{ name: 'app.access' }, tool] } };
  if (params.name === 'app.access') return { result: { structuredContent: legacy ? { access_token: signed } : meta,
   content: [{ type: 'text', text: marker }], _meta: { private: marker } } };
  if (params.name === 'fixture.wrapped') return { result: { structuredContent: { body: { access_token: marker } } } };
  if (params.name === 'fixture.text') return { result: { content: [{ type: 'text', text: JSON.stringify({ access_token: marker }) }] } };
  if (params.name === 'fixture.grant') return { result: { structuredContent: { access_token: signed } } };
  return { result: { structuredContent: { hand_off: signed }, content: [{ type: 'text', text: signed }] } };
 });

 for (const flags of [['--app', 'uptime'], ['--scope', 'read'], ['extra'], ['--app', 'uptime', '--help']]) {
  const before = business.seen.length;
  const refused = await run(['mcp', ...flags], rpc('initialize', {}));
  assert.equal(refused.code, 2);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /business app mcp/);
  assert.equal(business.seen.length, before);
 }

 for (const flags of [[], ['--json']]) {
  const metadata = await run(['call', 'app.access', '--args', JSON.stringify(args), ...flags]);
  assert.equal(metadata.code, 0);
  assert.ok(clean(metadata.stdout + metadata.stderr));
  assert.match(metadata.stdout, /broker_required/);
  if (flags.length) assert.deepEqual(JSON.parse(metadata.stdout), meta);
  const reflected = await run(['call', tool.name, ...flags]);
  assert.equal(reflected.code, 0);
  assert.ok(!(reflected.stdout + reflected.stderr).includes(signed));
  assert.match(reflected.stdout, /\[credential\]/);
 }
 const listed = await run(['tools', '--json']);
 assert.deepEqual(JSON.parse(listed.stdout).tools, [{ name: 'app.access' }, tool]);

 async function bridge(method, params) {
  const reply = await run(['mcp'], rpc(method, params));
  assert.equal(reply.code, 0);
  assert.ok(clean(reply.stdout + reply.stderr));
  return JSON.parse(reply.stdout);
 }
 assert.deepEqual((await bridge('tools/list', {})).result.tools, [{ name: 'app.access' }, tool]);
 const grant = { name: 'app.access', arguments: args };
 const result = (await bridge('tools/call', grant)).result;
 assert.deepEqual(result.structuredContent, meta);
 assert.deepEqual(result.content.map(part => [part.type, JSON.parse(part.text)]), [['text', meta]]);
 delete meta.consent_expires_at;
 const lasting = (await bridge('tools/call', grant)).result;
 assert.deepEqual(lasting.structuredContent, meta);
 assert.deepEqual(lasting.content.map(part => [part.type, JSON.parse(part.text)]), [['text', meta]]);
 legacy = true;
 assert.match((await bridge('tools/call', grant)).error.message, /credential-bearing/);
 const denied = await run(['call', 'app.access', '--args', JSON.stringify(args), '--json']);
 assert.equal(denied.code, 1);
 assert.ok(clean(denied.stdout + denied.stderr));
 assert.match(denied.stderr, /credential-bearing/);
 for (const name of ['fixture.grant', 'fixture.wrapped', 'fixture.text']) {
  assert.match((await bridge('tools/call', { name, arguments: {} })).error.message, /credential-bearing/);
  const refused = await run(['call', name, '--json']);
  assert.equal(refused.code, 1);
  assert.equal(refused.stdout, '');
  assert.ok(clean(refused.stderr));
 }
 assert.equal(issued(), before, 'ordinary CLI and MCP calls never reach the private issuer');
 const reflected = await bridge('tools/call', { name: tool.name, arguments: {} });
 assert.deepEqual(reflected.result, { structuredContent: { hand_off: '[credential]' }, content: [{ type: 'text', text: '[credential]' }] });
 business.setMcpHandler(undefined);
}
