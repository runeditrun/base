import assert from 'node:assert/strict';
import { rerBusiness } from './business-platform.mjs';

// Run as a returning agent. Script only the HTTP replies and check what actually crossed the MCP boundary.
export async function toolDiscoveryChecks({ cwd, env, responses, seen }) {
 const run = async (args, pages, calls = [], input, nextListing = []) => {
  const answers = [...pages, ...nextListing];
  let page = 0;
  responses.set('tools/list', (response, rpc) => {
   const answer = answers[page++];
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
  assert.deepEqual(params('tools/list'), pages.map((_, i) => {
   const cursor = pages[i - 1]?.result.nextCursor;
   return cursor === undefined ? {} : { cursor };
  }));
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
 const named = await run(['installation', 'status', '--app', 'i5'], [], [{ ...updated, name: 'installation.status' }]);
 assert.equal(named.code, 0, named.stderr);

 const manual = { name: reply.name, arguments: { request_id: 'r1', agent_kind: 'claude' } };
 const selected = { name: reply.name, arguments: { request_id: 'r1', agent_kind: 'codex' } };
 const command = ['call', reply.name, '--request-id', 'r1', '--agent-kind', 'claude'];
 const older = tool(reply.name, { request_id: { type: 'string' } });
 const old = await run(command, [list([older])], [manual]);
 assert.equal(old.code, 0, old.stderr);
 const modern = await run(command, pages, [selected]);
 assert.equal(modern.code, 0, modern.stderr);
 const frame = id => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: manual }) + '\n';
 const input = frame(8);
 const bridged = await run(['mcp'], pages, [selected], input);
 assert.deepEqual(JSON.parse(bridged.stdout).result.structuredContent.got, selected.arguments);

 // Neither order of an overlap may choose the target or override a different explicit author.
 const restricted = tool(reply.name, { agent_kind: { type: 'string', enum: ['claude'] } });
 const conflict = /lookup failed before the tool call.*conflicting/i;
 const overlap = (a, b) => [list([a], 'overlap'), list([b])];
 for (const reverse of [false, true]) {
  const pair = (a, b) => reverse ? overlap(b, a) : overlap(a, b);
  for (const [args, declarations] of [
   [alias, pair(update, legacy)],
   [[...command, '--json'], pair(reply, older)],
   [[...command, '--json'], pair(reply, restricted)],
  ]) {
   const failed = await run(args, declarations);
   assert.deepEqual([failed.code, failed.stdout], [1, '']);
   assert.match(failed.stderr, conflict);
   assert.doesNotMatch(failed.stderr, /outcome unknown|may have taken effect|do not repeat/i);
  }
  const blocked = await run(['mcp'], pair(reply, older), [], input);
  const { id, error } = JSON.parse(blocked.stdout);
  assert.deepEqual([id, error.code], [8, -32000]);
  assert.match(error.message, conflict);
 }

 // A second traversal would combine the first listing's installation_id with the next one's manual author.
 // Unrelated tools disagree, but both reply declarations make the same decisions.
 const current = tool(reply.name, { ...reply.inputSchema.properties, ...update.inputSchema.properties });
 const same = tool(reply.name, { installation_id: {}, agent_kind: { enum: ['claude', 'codex'] }, extra: {} });
 const changed = tool(reply.name, { ...older.inputSchema.properties, app: {} });
 const initial = [list([current, update], 'next'), list([same, legacy])];
 const replacement = overlap(changed, changed);
 const combined = [...command, '--app', 'i5', '--json'];
 const ambiguous = await run(combined, overlap(current, tool(reply.name, { installation_id: {} })));
 assert.deepEqual([ambiguous.code, ambiguous.stdout], [1, '']);
 assert.match(ambiguous.stderr, conflict);
 const firstCall = { name: reply.name, arguments: { ...selected.arguments, installation_id: 'i5' } };
 const nextCall = { name: reply.name, arguments: { ...manual.arguments, app: 'i5' } };
 const once = await run(combined, initial, [firstCall], undefined, replacement);
 assert.equal(once.code, 0, once.stderr);
 const fresh = await run(combined, replacement, [nextCall]);
 assert.equal(fresh.code, 0, fresh.stderr);
 const duplicate = await run([...alias, '--installation-id', 'i6'], overlap(update, update));
 assert.equal(duplicate.code, 2);
 assert.match(duplicate.stderr, /installation_id is given both/);
 const excluded = await run(command, overlap(restricted, restricted), [manual]);
 assert.equal(excluded.code, 0, excluded.stderr);

 // Two requests on one bridge session discover independently, even when one listing is unusable.
 const independent = await run(['mcp'], [list([reply, older]), list([reply, same])], [selected], input + frame(9));
 const messages = independent.stdout.trim().split('\n').map(line => JSON.parse(line));
 assert.deepEqual(messages.map(message => message.id).sort(), [8, 9]);
 assert.match(messages.find(message => message.error).error.message, conflict);
 assert.deepEqual(messages.find(message => message.result).result.structuredContent.got, selected.arguments);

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
