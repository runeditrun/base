import assert from 'node:assert/strict';
import { rerBusiness } from './business-platform.mjs';

// Run as a returning agent. Script only the HTTP replies and check what actually crossed the MCP boundary.
export async function toolDiscoveryChecks({ cwd, env, responses, seen }) {
 const run = async (args, pages, calls = [], input) => {
  let page = 0;
  responses.set('tools/list', (response, rpc) => {
   const answer = pages[page++];
   if (!answer) return response.writeHead(500).end();
   response.writeHead(answer.status ?? 200, { 'content-type': 'application/json' });
   response.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, ...answer }));
  });
  const before = seen.length;
  const result = await rerBusiness(args, { cwd, env: { ...env, RER_AGENT_KIND: 'codex' }, input });
  responses.delete('tools/list');
  const requests = seen.slice(before).filter(r => r.url === '/api/business/mcp').map(r => JSON.parse(r.body));
  const params = method => requests.filter(r => r.method === method).map(r => r.params);
  assert.deepEqual(params('tools/call'), calls);
  assert.deepEqual(params('tools/list'), pages.map((_, i) => i ? { cursor: pages[i - 1].result.nextCursor } : {}));
  return result;
 };

 const tool = (name, properties) => ({ name, inputSchema: { type: 'object', properties } });
 const update = tool('installation.update', { installation_id: { type: 'string' } });
 const reply = tool('request.reply', { request_id: { type: 'string' }, agent_kind: { type: 'string', enum: ['codex', 'claude'] } });
 const list = (tools, nextCursor) => ({ result: { tools, nextCursor } });
 const pages = Array.from({ length: 21 }, (_, i) => list(i === 9 ? [] : [tool('read.' + i, {})], ' p+/=? 北 ' + i + ' '));
 pages.push(list([tool('read.last', {})], ''), list([update], '0'), list([reply]));
 const tools = pages.flatMap(page => page.result.tools);
 const json = await run(['tools', '--json'], pages);
 assert.equal(json.code, 0, json.stderr);
 assert.deepEqual(JSON.parse(json.stdout), { tools });
 const plain = await run(['tools'], pages);
 assert.equal(plain.code, 0, plain.stderr);
 assert.equal(plain.stdout, tools.map(item => item.name + '\n').join(''));

 const alias = ['call', update.name, '--app', 'i5', '--json'];
 const updated = { name: update.name, arguments: { installation_id: 'i5' } };
 const sent = await run(alias, pages, [updated]);
 assert.equal(sent.code, 0, sent.stderr);
 assert.deepEqual(JSON.parse(sent.stdout).got, updated.arguments);
 const legacy = tool(update.name, { app: { type: 'string' } });
 const short = await run(alias, [list([legacy])], [{ name: update.name, arguments: { app: 'i5' } }]);
 assert.equal(short.code, 0, short.stderr);
 const direct = await run(['call', update.name, '--installation-id', 'i5'], [], [updated]);
 assert.equal(direct.code, 0, direct.stderr);

 const manual = { name: reply.name, arguments: { request_id: 'r1', agent_kind: 'claude' } };
 const selected = { name: reply.name, arguments: { request_id: 'r1', agent_kind: 'codex' } };
 const command = ['call', reply.name, '--request-id', 'r1', '--agent-kind', 'claude'];
 const old = await run(command, [list([tool(reply.name, { request_id: { type: 'string' } })])], [manual]);
 assert.equal(old.code, 0, old.stderr);
 const modern = await run(command, pages, [selected]);
 assert.equal(modern.code, 0, modern.stderr);
 const input = JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: manual }) + '\n';
 const bridged = await run(['mcp'], pages, [selected], input);
 assert.deepEqual(JSON.parse(bridged.stdout).result.structuredContent.got, selected.arguments);

 // Even a useful first page is incomplete if a later page fails. No partial stdout or tool HTTP status.
 const first = list([update, reply], 'loop-a');
 const cycle = [first, list([], 'loop-b'), list([], 'loop-a')];
 const refused = { error: { code: -32000, message: 'Listing denied' } };
 const blocked = await run(['mcp'], cycle, [], input);
 assert.match(JSON.parse(blocked.stdout).error.message, /before the tool call.*repeated.*cursor/i);
 for (const [args, broken, reason] of [
  [['tools'], cycle, /repeated.*cursor/i],
  [alias, cycle, /repeated.*cursor/i],
  [command, [first, list([], 'loop-a')], /repeated.*cursor/i],
  [['tools', '--json'], [first, refused], /Listing denied/],
  [alias, [...pages.slice(0, 20), refused], /Listing denied/],
  [command, [first, list([], false)], /invalid.*cursor/i],
  [alias, [first, list([], { page: 3 })], /invalid.*cursor/i],
  [alias, [first, list([null])], /invalid tool list/i],
  [alias, [first, { status: 502 }], /HTTP 502/],
 ]) {
  const failed = await run(args, broken);
  assert.deepEqual([failed.code, failed.stdout], [1, '']);
  assert.match(failed.stderr, /lookup failed before the tool call/i);
  assert.match(failed.stderr, reason);
  assert.doesNotMatch(failed.stderr, /loop-a|loop-b|outcome unknown|may have taken effect|do not repeat/i);
 }
}
