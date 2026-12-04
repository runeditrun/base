import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

export async function businessMcpAccessChecks(business, run) {
 const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
 const signed = [part({ alg: 'ES256', typ: 'at+jwt', kid: 'fixture' }), part({ sub: 'fixture' }), randomBytes(64).toString('base64url')].join('.');
 const rpc = (method, params) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n';
 const tool = { name: 'read_handover', description: 'Read the handover' };
 let accessCalls = 0;
 business.setMcpHandler(({ method, params }) => {
  if (method === 'tools/list') return { result: { tools: [{ name: 'app.access' }, tool] } };
  if (params.name === 'app.access') accessCalls++;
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
  const denied = await run(['call', 'app.access', ...flags]);
  assert.equal(denied.code, 1);
  assert.equal(denied.stdout, '');
  assert.match(denied.stderr, /reserved for the paired app/);
  const reflected = await run(['call', tool.name, ...flags]);
  assert.equal(reflected.code, 0);
  assert.ok(!(reflected.stdout + reflected.stderr).includes(signed));
  assert.match(reflected.stdout, /\[credential\]/);
 }
 const listed = await run(['tools', '--json']);
 assert.deepEqual(JSON.parse(listed.stdout).tools, [tool]);

 async function bridge(method, params) {
  const reply = await run(['mcp'], rpc(method, params));
  assert.equal(reply.code, 0);
  assert.ok(!(reply.stdout + reply.stderr).includes(signed));
  return JSON.parse(reply.stdout);
 }
 assert.deepEqual((await bridge('tools/list', {})).result.tools, [tool]);
 assert.match((await bridge('tools/call', { name: 'app.access', arguments: {} })).error.message, /reserved for the paired app/);
 assert.match((await bridge('tools/call', { name: 'fixture.grant', arguments: {} })).error.message, /credential-bearing/);
 assert.equal(accessCalls, 0, 'general callers never reach the grant issuer');
 const reflected = await bridge('tools/call', { name: tool.name, arguments: {} });
 assert.deepEqual(reflected.result, { structuredContent: { hand_off: '[credential]' }, content: [{ type: 'text', text: '[credential]' }] });
 business.setMcpHandler(undefined);
}
