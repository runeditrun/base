import test from 'node:test';
import assert from 'node:assert/strict';
import { rerBusiness, platform } from './fixtures/business-platform.mjs';
import { senderHandoff } from './fixtures/sender-handoff.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopReturnChecks } from './fixtures/desktop-return.mjs';
import { grantChildChecks } from './fixtures/grant-child.mjs';
import { createCredentialStore } from './business/keychain.mjs';
import { credentialHandle } from './business/state.mjs';

const rer = fileURLToPath(new URL('../global/rer.mjs', import.meta.url));
const dispatcher = fileURLToPath(new URL('../bin/rer.mjs', import.meta.url));
const mode = async path => (await stat(path)).mode & 0o777;

async function checkDiscovery(t, cwd) {
 const { origin, seen, tools } = await platform(t);
 const state = join(cwd, 'discovery');
 const env = { PATH: process.env.PATH, HOME: join(cwd, 'discovery-home'), RER_BUSINESS_STATE_DIR: state };
 const sealed = { ...env, RER_BUSINESS_CREDENTIAL_DIR: join(state, 'credentials') };
 const readOnly = { ...sealed, NODE_OPTIONS: '--permission --allow-fs-read=*' };
 const connected = await rerBusiness(['connect', '--business', 'biz_1', '--origin', origin, '--timeout', '30'], { cwd, env: sealed });
 assert.equal(connected.code, 0, connected.stderr);
 const name = 'read_handover';
 tools.push({ name, inputSchema: { type: 'object', properties: {} } });
 const input = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
  { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: {} } },
 ];
 const snapshot = async () => Promise.all((await readdir(state, { recursive: true })).sort().map(async path => {
  const { ino, ctimeNs } = await stat(join(state, path), { bigint: true });
  return [ino, ctimeNs];
 }));
 async function discover(environment, verb, { cached = false } = {}) {
  const start = seen.length, bridge = verb === 'mcp';
  const result = await rerBusiness(bridge ? ['mcp'] : ['tools', '--json'], { cwd, env: environment, input: bridge ? input : undefined });
  assert.equal(result.code, 0, result.stderr);
  if (bridge) {
   const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
   assert.deepEqual(replies.map(reply => reply.id), [1, 2, 3]);
   assert.equal(replies[0].result.protocolVersion, '2025-11-25');
   assert.deepEqual(replies[1].result.tools, tools);
   assert.equal(replies[2].result.structuredContent.hand_off, 'connect Cloudflare next');
  } else assert.deepEqual(JSON.parse(result.stdout), { tools });
  const requests = seen.slice(start).map(({ url, body }) => url === '/api/business/mcp' ? JSON.parse(body).method : url);
  const expected = ['initialize', 'notifications/initialized', 'tools/list'];
  if (!cached) expected.unshift('/api/business/executors/token');
  if (bridge) expected.push('tools/call');
  assert.deepEqual(requests, expected);
 }
 // Each process mints once, even on restart. All three bridge frames share that session.
 const original = await snapshot();
 const call = await rerBusiness(['call', name, '--json'], { cwd, env: readOnly });
 assert.equal(call.code, 0, call.stderr);
 assert.equal(JSON.parse(call.stdout).hand_off, 'connect Cloudflare next');
 for (const environment of [sealed, readOnly]) {
  for (const verb of ['tools', 'mcp']) {
   await discover(environment, verb);
   assert.deepEqual(await snapshot(), original, `business ${verb} changed the pairing folder`);
  }
 }
 // Ordinary discovery shares its disk cache across processes. Sealed discovery ignores it.
 await discover(env, 'tools');
 const cached = await snapshot();
 assert.equal(cached.length, original.length + 1);
 await discover(readOnly, 'tools');
 await discover(readOnly, 'mcp');
 await discover(env, 'mcp', { cached: true });
 assert.deepEqual(await snapshot(), cached);
}

async function checkCallInput({ cwd, env, seen, tools }) {
 const name = 'plan.draft', path = join(cwd, 'plan.json');
 const repeated = '{"route_marker":"orchard","route_marker":"harbor"}';
 const nested = String.raw`{"stops":[{"route_marker":"orchard","route_\u006darker":"harbor"}]}`;
 await writeFile(path, nested, { mode: 0o600 });
 const start = seen.length;
 const deliveries = () => seen.slice(start).filter(r => r.url === '/api/business/mcp')
  .map(r => JSON.parse(r.body)).filter(r => r.method === 'tools/call').map(r => r.params);
 const call = (flags, input) => rerBusiness(['call', name, ...flags, '--json'], { cwd, env, input });
 for (const [flags, input] of [
  [['--args', repeated]], [['--args-file', path]], [['--args-file', '-'], nested],
  [['--plan', '[' + nested + ']']], [['--plan', '@' + path]],
 ]) {
  const refused = await call(flags, input);
  assert.deepEqual([refused.code, refused.stdout], [2, '']);
  assert.match(refused.stderr, /each JSON field name only once/);
  assert.doesNotMatch(refused.stderr, /route_|orchard|harbor/);
 }
 // Keep the original tokens until the command reads them. A JS number here would hide the loss.
 const rounded = '17.0000000000000001', tiny = '1e-400', huge = '1e400', adjacent = '9007199254740993', fraction = '-0.10000000000000001';
 const lossy = [rounded, tiny, huge, adjacent, fraction, '1e-999999999999'];
 const draft = number => `{"note":"private draft","stops":[{"revision":${number}}]}`;
 await writeFile(path, draft(tiny));
 for (const [flags, input] of [
  [['--args', draft(rounded)]], [['--args-file', path]], [['--args-file', '-'], draft(huge)],
  [['--plan', `[${adjacent}]`]], [['--plan', '@' + path]], [['--args', draft(fraction)]],
 ]) {
  const refused = await call(flags, input);
  assert.deepEqual([refused.code, refused.stdout], [2, '']);
  assert.match(refused.stderr, /JSON number/);
  assert.doesNotMatch(refused.stderr, /private draft|revision/);
  for (const number of lossy) assert.ok(!refused.stderr.includes(number));
 }
 assert.equal(seen.length, start);

 // Names can recur in separate objects. Text resembling JSON stays text.
 const plan = { stops: [{ route_marker: 'orchard' }, { route_marker: 'harbor' }], note: repeated, ready: false, amount: 1.5, extra: null };
 tools.push({ name, inputSchema: { type: 'object', properties: { installation_id: { type: 'string' } } } });
 const valid = `{"plan":${JSON.stringify(plan)},"counts":[17.00,170e-1,-0.10,1.23E+2,0.00000001,1e21,9007199254740992,-0e99999999],"id":"9007199254740993"}`;
 const expected = { plan, counts: [17, 17, -0.1, 123, 1e-8, 1e21, 9007199254740992, 0], id: '9007199254740993' };
 const corrected = await call(['--args', valid, '--app', 'i1']);
 assert.equal(corrected.code, 0, corrected.stderr);
 const args = { ...expected, installation_id: 'i1' };
 assert.deepEqual(deliveries(), [{ name, arguments: args }]);

 // Preserve parse errors and request ids, then accept the correction in the same session.
 const frame = (id, json) => `{"jsonrpc":"2.0","id":${JSON.stringify(id)},"method":"tools/call","params":{"name":"${name}","arguments":${json}}}`;
 const invalid = lossy.map((number, i) => frame(`bad-${i}`, draft(number)));
 const input = ['{', 'null', frame(1, nested), ...invalid, frame(2, valid)].join('\n') + '\n';
 const result = await rerBusiness(['mcp'], { cwd, env, input });
 assert.deepEqual([result.code, result.stderr], [0, '']);
 const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
 assert.equal(replies.length, 4 + lossy.length);
 for (const [i, number] of lossy.entries()) {
  const refusal = replies.find(r => r.id === `bad-${i}`).error;
  assert.equal(refusal.code, -32602);
  assert.match(refusal.message, /JSON number/);
  assert.ok(!refusal.message.includes(number) && !refusal.message.includes('private draft'));
 }
 assert.deepEqual(replies.filter(r => r.id === null).map(r => r.error.code), [-32700, -32600]);
 const error = replies.find(r => r.id === 1).error;
 assert.equal(error.code, -32602);
 assert.match(error.message, /each JSON field name only once/);
 assert.doesNotMatch(JSON.stringify(error), /route_|orchard|harbor/);
 assert.deepEqual(replies.find(r => r.id === 2).result.structuredContent.got, expected);
 assert.deepEqual(deliveries(), [{ name, arguments: args }, { name, arguments: expected }]);
}

async function checkReplyCatalog({ cwd, env, responses, replies }) {
 const selected = { ...env, RER_AGENT_KIND: 'codex' };
 const name = 'request.reply', args = { request_id: 'r1', session: 's1', state: 'done', words: 'Done.', agent_kind: 'claude' };
 const declared = '"properties":{"agent_kind":{"enum":["codex"]}}', empty = String.raw`"propert\u0069es":{}`;
 const ambiguous = [`${declared},${empty}`, `${empty},${declared}`];
 const before = replies.length;
 // Write the catalog directly so neither spelling is lost to JSON.stringify.
 const catalogs = [];
 responses.set('tools/list', (response, { id }) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(`{"jsonrpc":"2.0","id":${id},"result":{"tools":[{"name":"request.reply","inputSchema":{${catalogs.shift()}}}]}}`);
 });
 const lookupFailed = message => {
  assert.match(message, /tool lookup failed before the tool call.*duplicate JSON field/i);
  assert.doesNotMatch(message, /unknown|refused|agent_kind|properties|claude|codex/i);
 };
 for (const fields of ambiguous) {
  catalogs.push(fields);
  const result = await rerBusiness(['call', name, '--args', JSON.stringify(args), '--json'], { cwd, env: selected });
  assert.deepEqual([result.code, result.stdout, replies.length], [1, '', before], fields);
  lookupFailed(result.stderr);
 }
 // The same bridge can still use both an old catalog and a current one.
 catalogs.push(...ambiguous, empty, declared);
 const input = ['first', 'second', 'old', 'current'].map(id => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }));
 const bridge = await rerBusiness(['mcp'], { cwd, env: selected, input });
 responses.delete('tools/list');
 assert.equal(bridge.code, 0);
 assert.equal(catalogs.length, 0);
 const frames = bridge.stdout.trim().split('\n').map(line => JSON.parse(line));
 assert.deepEqual(frames.map(frame => frame.id), input.map(frame => frame.id));
 for (const frame of frames.slice(0, 2)) {
  assert.equal(frame.error.code, -32000);
  assert.ok(!('result' in frame));
  lookupFailed(frame.error.message);
 }
 assert.equal(bridge.stderr.trim(), frames.slice(0, 2).map(frame => frame.error.message).join('\n'));
 const expected = [args, { ...args, agent_kind: 'codex' }];
 assert.deepEqual(frames.slice(2).map(frame => frame.result.structuredContent.got), expected);
 assert.deepEqual(replies.slice(before), expected);
}

async function checkMixedReplies({ cwd, env, responses }) {
 const selected = { ...env, RER_AGENT_KIND: 'codex' }, name = 'request.reply';
 const invalid = ['lookup', 'outerError', 'outerResult'], valid = ['wrapped', 'direct'];
 const samples = [...invalid, ...valid];
 const calls = [];
 let lookups = 0;
 const refusal = id => ({ jsonrpc: '2.0', id, error: { code: -32011, message: 'Declined' } });
 const receipt = { data: refusal(7) };
 const send = (response, body) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
 };
 // The first request of each run must stop at discovery, before tools/call.
 responses.set('tools/list', (response, { id }) => {
  const catalog = { jsonrpc: '2.0', id, result: { tools: [] } };
  send(response, ++lookups === 1 ? { ...refusal(id), data: catalog } : catalog);
 });
 responses.set('tools/call', (response, { id, params }) => {
  const { sample } = params.arguments;
  calls.push(sample);
  const success = { jsonrpc: '2.0', id, result: { structuredContent: { done: true } } };
  if (sample === 'outerError') return send(response, { ...refusal(id), data: success });
  if (sample === 'outerResult') return send(response, { ...success, data: refusal(id) });
  // Neither wrapper metadata nor a user's data field is a second reply.
  const reply = { jsonrpc: '2.0', id, result: { structuredContent: receipt } };
  send(response, sample === 'wrapped' ? { id: 'trace', error: null, requestId: 'local', data: reply } : reply);
 });
 const failed = (sample, message) => {
  assert.match(message, /ambiguous MCP reply/i);
  assert.doesNotMatch(message, /refused|declined|done|32011/i);
  if (sample === 'lookup') {
   assert.match(message, /tool lookup failed before the tool call/i);
   assert.doesNotMatch(message, /outcome unknown|do not repeat/i);
  } else assert.match(message, /outcome unknown.*do not repeat.*authoritative Business state/i);
 };
 for (const sample of samples) {
  const result = await rerBusiness(['call', name, '--sample', sample, '--json'], { cwd, env: selected });
  if (valid.includes(sample)) assert.deepEqual(result, { code: 0, stdout: JSON.stringify(receipt) + '\n', stderr: '' });
  else {
   assert.deepEqual([result.code, result.stdout], [1, '']);
   failed(sample, result.stderr);
  }
 }
 assert.equal(lookups, samples.length);
 assert.deepEqual(calls.splice(0), samples.slice(1));
 lookups = 0;
 const input = samples.map(sample => ({ jsonrpc: '2.0', id: sample, method: 'tools/call', params: { name, arguments: { sample } } }));
 const bridge = await rerBusiness(['mcp'], { cwd, env: selected, input });
 responses.delete('tools/list');
 responses.delete('tools/call');
 assert.equal(bridge.code, 0);
 assert.equal(lookups, samples.length);
 assert.deepEqual(calls, samples.slice(1));
 const frames = bridge.stdout.trim().split('\n').map(line => JSON.parse(line));
 assert.deepEqual(frames.map(frame => frame.id), samples);
 const errors = frames.slice(0, invalid.length);
 for (const frame of errors) {
  assert.equal(frame.error.code, -32000);
  assert.ok(!('result' in frame));
  failed(frame.id, frame.error.message);
 }
 assert.equal(bridge.stderr.trim(), errors.map(frame => frame.error.message).join('\n'));
 assert.deepEqual(frames.slice(invalid.length), valid.map(id => ({ jsonrpc: '2.0', id, result: { structuredContent: receipt } })));
}

async function checkCallReceipts({ cwd, env, responses }) {
 const name = 'plan.draft', calls = [];
 const lossy = {
  adjacent: '{"revision":9007199254740993,"note":"private draft"}',
  fraction: '{"steps":[{"count":17.0000000000000001}]}',
  tiny: '{"count":1e-400}',
  huge: '{"count":1e400}',
 };
 const exact = '{"revision":170e-1,"counts":[0.10,1e-8,9007199254740992],"id":"9007199254740993"}';
 const expected = { revision: 17, counts: [0.1, 1e-8, 9007199254740992], id: '9007199254740993' };
 const mismatched = ['rounded', 'wrapped', 'duplicate', 'heldMismatch'];
 // Neither the last flag nor the last server sentence can decide the outcome.
 const duplicates = {
  lastTrue: '"result":{"isError":false,"structuredContent":{"accepted":true},"isError":true}',
  lastFalse: '"result":{"isError":true,"structuredContent":{"accepted":true},"isError":false}',
  lastHarbor: String.raw`"error":{"code":-32011,"message":"orchard","mess\u0061ge":"harbor"}`,
  lastOrchard: String.raw`"error":{"code":-32011,"mess\u0061ge":"harbor","message":"orchard"}`,
  nested: '"result":{"isError":true,"structuredContent":{"code":"orchard","code":"harbor"}}',
 };
 const badCodes = { fractional: '-32000.0000000000001', adjacentCode: '9007199254740993', tinyCode: '1e-400' };
 const invalid = [...Object.keys(lossy), ...mismatched, ...Object.keys(duplicates), ...Object.keys(badCodes), 'malformed'];
 // A structured field shadows the outer value even if we cannot print it.
 const held = '"result":{"isError":true,"balance":42,"attempt":1e400,"structuredContent":{"code":"held","message":"Review 1e-400. orchard","secret":"orchard","current_revision":9007199254740993,"balance":1e-400,"count":170e-1,"fee":0.10}}';
 const safe = { code: 'held', message: 'Review 1e-400. [credential]', count: 17, fee: 0.1 };
 const protocol = code => String.raw`"error":{"c\u006fde":${code},"message":"Check the draft.","data":{"code":1e400}}`;
 const refusals = {
  held, heldMismatch: held, protocol: protocol('-320110e-1'),
  malformed: '"result":{"isError":true,"structuredContent":1e400}',
 };
 const content = text => [{ type: 'text', text }];
 responses.set('tools/call', (response, { id, params }) => {
  const { sample } = params.arguments;
  calls.push(sample);
  const receipt = lossy[sample] ?? exact;
  // Write the original number tokens directly. A paired text block keeps
  // the same digits even when a JS parse would round the structured copy.
  const result = sample === 'text' ? JSON.stringify({ content: content(lossy.adjacent) })
   : sample === 'fraction' ? `{"structuredContent":${receipt}}`
   : `{"content":${JSON.stringify(content(receipt))},"structuredContent":${receipt}}`;
  // Use raw ID tokens too. An equivalent exponent is fine, a rounded match is not.
  const wireId = sample === 'exact' ? `${id}0e-1`
   : sample === 'duplicate' ? `${id + 1},"id":${id}`
   : mismatched.includes(sample) ? `${id}.00000000000000001` : id;
  const outcome = duplicates[sample] ?? refusals[sample] ?? (badCodes[sample] ? protocol(badCodes[sample]) : `"result":${result}`);
  const reply = String.raw`{"jsonrpc":"2.0","i\u0064":${wireId},${outcome}}`;
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(['tiny', 'wrapped', 'nested', 'held', 'fractional'].includes(sample) ? `{"data":${reply}}` : reply);
 });
 const unconfirmed = (message, sample) => {
  if (duplicates[sample]) assert.match(message, /duplicate JSON field/i);
  else if (badCodes[sample]) assert.match(message, /invalid MCP error/i);
  else if (sample === 'malformed') assert.match(message, /unusable tool result/i);
  else assert.match(message, mismatched.includes(sample) ? /mismatched MCP reply/i : /JSON number/i);
  assert.doesNotMatch(message, /refused|accepted|orchard|harbor|check the draft|review 1e-400/i);
  assert.doesNotMatch(message, /00000000000000001/);
  assert.match(message, /outcome unknown.*do not repeat.*authoritative Business state/i);
  assert.doesNotMatch(message, /private draft|revision|steps|count|900719925474099[23]|17|1e-?400/);
 };
 const call = (sample, ...flags) => rerBusiness(['call', name, '--sample', sample, ...flags], { cwd, env });
 for (const sample of invalid) {
  for (const flags of [[], ['--json']]) {
   const result = await call(sample, ...flags);
   assert.deepEqual([result.code, result.stdout], [1, '']);
   unconfirmed(result.stderr, sample);
   assert.deepEqual(calls.splice(0), [sample]);
  }
 }
 assert.deepEqual(await call('exact'), { code: 0, stdout: 'revision: 17\ncounts:\n  - 0.1\n  - 1e-8\n  - 9007199254740992\nid: 9007199254740993\n', stderr: '' });
 assert.deepEqual(await call('exact', '--json'), { code: 0, stdout: JSON.stringify(expected) + '\n', stderr: '' });
 assert.deepEqual(calls.splice(0), ['exact', 'exact']);

 const refused = await call('held', '--json');
 assert.equal(refused.code, 1);
 assert.deepEqual(JSON.parse(refused.stdout), safe);
 assert.equal(refused.stderr, 'Business refused: Review 1e-400. [credential] (held)\ncount: 17\nfee: 0.1\n');
 assert.deepEqual(await call('protocol', '--json'), { code: 1, stdout: '', stderr: 'Business MCP refused plan.draft. The server said: Check the draft.\n' });
 assert.deepEqual(calls.splice(0), ['held', 'protocol']);

 const samples = [...invalid, 'held', 'protocol', 'exact', 'text'];
 const input = samples.map(sample => ({ jsonrpc: '2.0', id: sample, method: 'tools/call', params: { name, arguments: { sample } } }));
 const bridge = await rerBusiness(['mcp'], { cwd, env, input });
 assert.equal(bridge.code, 0);
 assert.deepEqual(calls, samples);
 const replies = bridge.stdout.trim().split('\n').map(line => JSON.parse(line));
 assert.deepEqual(replies.map(reply => reply.id), samples);
 for (const reply of replies.slice(0, invalid.length)) {
  assert.equal(reply.error.code, -32000);
  assert.ok(!('result' in reply));
  unconfirmed(reply.error.message, reply.id);
 }
 assert.equal(bridge.stderr.trim(), replies.slice(0, invalid.length).map(reply => reply.error.message).join('\n'));
 assert.deepEqual(replies.at(-4).result, { isError: true, content: content('Business refused. The server said: Review 1e-400. [credential].'), structuredContent: safe });
 assert.deepEqual(replies.at(-3).error, { code: -32011, message: 'Business MCP refused tools/call. The server said: Check the draft.' });
 assert.deepEqual(replies.at(-2).result, { content: content(exact), structuredContent: expected });
 assert.deepEqual(replies.at(-1).result, { content: content(lossy.adjacent) });
 responses.delete('tools/call');
}

async function checkBridgeIds({ cwd, env, responses }) {
 const calls = [], pending = new Map();
 responses.set('tools/call', (response, { id, params }) => {
  const { job } = params.arguments;
  calls.push(job);
  pending.set(job, outcome => {
   response.writeHead(200, { 'content-type': 'application/json' });
   response.end(JSON.stringify({ jsonrpc: '2.0', id, ...outcome }));
  });
  if (job !== 'first' && job !== 'second') return pending.get(job)({ result: { structuredContent: { job } } });
  if (pending.size === 2) pending.get('second')({ error: { code: -32011, message: 'Second declined' } });
 });

 // Keep both requests in flight. Release the first only after the second reply reaches stdout.
 const child = spawn(process.execPath, ['--', rer, 'business', 'mcp'], { cwd, env, timeout: 30_000 });
 const closed = once(child, 'close');
 const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
 const frame = (id, job, nestedId = '7') => `{"jsonrpc":"2.0","method":"tools/call","params":{"name":"plan.draft","arguments":{"job":"${job}","id":${nestedId}}},"i\\u0064":${id}}\n`;
 // Reading the wire as ordinary JS numbers would hide the collision from this check too.
 const read = async () => JSON.parse((await lines.next()).value, (key, value, context) =>
  key === 'id' && typeof value === 'number' ? BigInt(context.source) : value);
 try {
  child.stdin.write(frame('9007199254740992', 'first') + frame('9007199254740993', 'second'));
  const second = await read();
  assert.equal(second.id, 9007199254740993n);
  assert.equal(second.error.code, -32011);
  assert.match(second.error.message, /Second declined/);
  pending.get('first')({ result: { structuredContent: { job: 'first' } } });
  assert.deepEqual(await read(), { jsonrpc: '2.0', id: 9007199254740992n, result: { structuredContent: { job: 'first' } } });

  child.stdin.write(frame('-9007199254740993', 'rounded', '9007199254740993'));
  const local = await read();
  assert.equal(local.id, -9007199254740993n);
  assert.equal(local.error.code, -32602);
  assert.match(local.error.message, /JSON number/);
  child.stdin.write(frame('"bz_test_hidden"', 'masked'));
  const masked = await read();
  assert.equal(masked.id, null);
  assert.equal(masked.error.code, -32600);
  assert.doesNotMatch(masked.error.message, /hidden/);

  // Neither spelling owns this error. Only the concurrent, unambiguous 82 can get a receipt.
  child.stdin.write(frame('81,"id":82', 'ambiguous') + frame('82', 'legitimate'));
  const invalid = await read();
  assert.deepEqual([invalid.id, invalid.error.code], [null, -32600]);
  assert.deepEqual(await read(), { jsonrpc: '2.0', id: 82n, result: { structuredContent: { job: 'legitimate' } } });

  child.stdin.end(frame('null', 'notification') + frame('"9007199254740993"', 'next'));
  assert.deepEqual(await read(), { jsonrpc: '2.0', id: '9007199254740993', result: { structuredContent: { job: 'next' } } });
  assert.ok((await lines.next()).done);
  assert.equal((await closed)[0], 0);
  assert.deepEqual(calls.sort(), ['first', 'legitimate', 'next', 'second']);
 } finally {
  responses.delete('tools/call');
  if (child.exitCode === null) child.kill();
  await closed;
 }
}

test('inside Codex\'s sandbox with nothing set, connect keeps all of rer in the folder\'s .rer-home (credential an owner-only file, nothing in HOME, no Keychain) and later calls there find it; a refusing Keychain falls back in one line; no network exits 69 with one line; --timeout stops only between polls, so an approval answered after it is stored; the pairing reports the agent that answers', async t => {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'rer-business-connect-')));
 t.after(() => rm(root, { recursive: true, force: true }));
 const guard = await realpath(await mkdtemp(join(tmpdir(), 'rer-grant-child-')));
 t.after(() => rm(guard, { recursive: true, force: true }));
 await grantChildChecks(guard);
 await desktopReturnChecks(root);
 await checkDiscovery(t, root);
 const sender = senderHandoff(root);
 // The Business gives a day-long Cloudflare key to a rer that asks with the header, and a day-long tool bearer.
 const lease = (body, hours) => ({ lease_id: body.lease_id, grant_id: body.grant_id, business_id: 'biz_1', executor_id: 'exe_1', account_id: 'a'.repeat(32),
  credential: 'cfut_' + 'k'.repeat(40), cleanup_status: 'active', provider_credential_revoked: false, credential_expires_at: new Date(Date.now() + hours * 3_600_000).toISOString() });
 const cloudflare = ({ headers, body }) => ({ body: lease(body, headers['rer-cloudflare-lease-max-seconds'] === '86400' ? 23 : 0.25) });
 const responses = new Map();
 const { origin, credential, seen, tasks, tools, replies, expireReply } = await platform(t, { sender: sender.answer, cloudflare, tokenSeconds: 86_400, responses });
 // As the Connect prompt runs it: a plain rer command in the working folder inside Codex's sandbox, HOME elsewhere.
 // Later commands in that folder (sandboxed or not) find the same home without any setting.
 const cwd = join(root, 'work'), folderHome = join(cwd, '.rer-home');
 await mkdir(cwd);
 const env = { PATH: process.env.PATH, HOME: join(root, 'home') }, sandboxed = { ...env, CODEX_SANDBOX: 'seatbelt' };
 const stateDir = join(folderHome, 'business'), credentials = join(stateDir, 'credentials');

 const connected = await rerBusiness(['connect', '--business', 'biz_1', '--origin', origin, '--timeout', '30'], { cwd, env: sandboxed });
 assert.equal(connected.code, 0, connected.stderr);
 assert.match(connected.stdout, /^Code: WDJB-MJHT$/m);
 assert.ok(connected.stdout.includes(`Approved. Device credential stored in ${credentials}.`), connected.stdout);
 // The security property: one 0600 file in a 0700 folder inside a 0700 state folder, holding exactly the credential.
 const files = await readdir(credentials);
 assert.equal(files.length, 1);
 assert.equal(await mode(join(credentials, files[0])), 0o600);
 assert.equal(await mode(credentials), 0o700);
 assert.equal(await mode(stateDir), 0o700);
 assert.equal(await readFile(join(credentials, files[0]), 'utf8'), credential);
 // The home is owner-only and keeps itself out of any repository it sits in; HOME was never written.
 assert.equal(await mode(folderHome), 0o700);
 assert.match(await readFile(join(folderHome, '.gitignore'), 'utf8'), /^\*$/m);
 await assert.rejects(stat(env.HOME), { code: 'ENOENT' });
 // The same store the CLI uses reads it without ever starting an OS credential tool.
 const noKeychain = () => assert.fail('the OS credential store was used');
 assert.equal(await createCredentialStore({ platform: 'darwin', env: { ...env, RER_HOME: folderHome }, run: noKeychain }).get(credentialHandle(origin, 'biz_1')), credential);
 const sandbox = createCredentialStore({ platform: 'darwin', env: { ...env, RER_HOME: join(root, 'other') }, run: noKeychain }), probe = credentialHandle(origin, 'biz_3');
 await sandbox.check(); await sandbox.set(probe, credential); assert.equal(await sandbox.get(probe), credential); await sandbox.delete(probe);
 assert.equal(await sandbox.get(probe), null);
 // A pairing an older rer kept in the Keychain with a state folder still reads there.
 const legacy = async (binary, args) => args[0] === 'find-generic-password' ? { code: 0, stdout: 'bz_device_' + 'l'.repeat(43) + '\n', stderr: '' } : assert.fail('only a read was expected');
 assert.equal(await createCredentialStore({ platform: 'darwin', env: { ...env, RER_BUSINESS_STATE_DIR: join(root, 'legacy') }, run: legacy }).get(probe), 'bz_device_' + 'l'.repeat(43));

 await sender.check((args, options = {}) => rerBusiness(args, { cwd, env, ...options }));
 // This is a session pairing. A command-line flag cannot turn it into
 // consent for an unattended desktop agent, or consume a second pairing.
 const startsBeforeDesktop = seen.filter(request => request.url === '/api/business/executors/device-pairings').length;
 const desktop = await rerBusiness(['connect', '--business', 'biz_1', '--origin', origin, '--mode', 'desktop'], { cwd, env });
 assert.equal(desktop.code, 1, desktop.stderr);
 assert.match(desktop.stderr, /no active desktop helper approval/);
 assert.equal(seen.filter(request => request.url === '/api/business/executors/device-pairings').length, startsBeforeDesktop);
 await assert.rejects(stat(join(stateDir, 'service.json')), { code: 'ENOENT' });
 // A fresh invitation selects this paired folder without creating or replacing its device credential.
 const key = 'ak_' + crypto.randomUUID() + crypto.randomUUID();
 const reconnect = await rerBusiness(['connect', '--business', 'biz_1', '--origin', origin], { cwd, env: { ...env, RER_BUSINESS_CONNECT_KEY: key } });
 assert.equal(reconnect.code, 0, reconnect.stderr);
 const selection = seen.find(request => request.url === '/api/business/executors/self/connect');
 assert.equal(selection.bearer, `Bearer ${credential}`);
 assert.deepEqual(JSON.parse(selection.body), { key });
 assert.ok(!(reconnect.stdout + reconnect.stderr).includes(key));
 assert.equal(seen.filter(request => request.url === '/api/business/executors/device-pairings').length, startsBeforeDesktop);
 const status = await rerBusiness(['status', '--json'], { cwd, env });
 assert.equal(status.code, 0, status.stderr);
 assert.deepEqual([JSON.parse(status.stdout).paired, JSON.parse(status.stdout).credential_storage], [true, credentials]);
 const call = await rerBusiness(['call', 'read_handover', '--json'], { cwd, env });
 assert.equal(call.code, 0, call.stderr);
 assert.equal(JSON.parse(call.stdout).hand_off, 'connect Cloudflare next');
 // Only a failed send of the requested tool can report an HTTP status on nonzero exit.
 const read = () => rerBusiness(['call', 'read_handover', '--json'], { cwd, env });
 const forged = { http_status: 502 };
 responses.set('tools/call', { structuredContent: forged });
 assert.equal((await read()).code, 0);
 responses.set('tools/call', { isError: true, ...forged, structuredContent: { ...forged, code: 'denied' } });
 const denied = await read();
 assert.equal(denied.code, 1);
 assert.deepEqual(JSON.parse(denied.stdout), { code: 'denied' });
 responses.set('tools/call', 502);
 const failed = await read();
 assert.equal(failed.code, 1);
 assert.deepEqual(JSON.parse(failed.stdout), { http_status: 502 });
 // A broken error body must never authorize a second send, even after 401 headers.
 let attempts = 0;
 responses.set('tools/call', response => {
  attempts++;
  response.writeHead(401, { 'content-length': 1024 });
  response.write(JSON.stringify({ error: credential }));
  setTimeout(() => response.destroy(), 50);
 });
 const torn = await read();
 assert.equal(attempts, 1);
 assert.deepEqual([torn.code, torn.stdout], [1, '']);
 assert.match(torn.stderr, /401/);
 assert.ok(!torn.stderr.includes(credential));
 // The bridge passes through legal text-only content. A structured CLI read cannot use it.
 const content = [{ type: 'text', text: 'draft' }];
 responses.set('tools/call', { content });
 const textOnly = await read();
 assert.deepEqual([textOnly.code, textOnly.stdout], [1, '']);
 const frame = { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'read_handover', arguments: {} } };
 const bridged = await rerBusiness(['mcp'], { cwd, env, input: JSON.stringify(frame) + '\n' });
 assert.deepEqual(JSON.parse(bridged.stdout), { jsonrpc: '2.0', id: frame.id, result: { content } });
 responses.set('tools/call', 401);
 responses.set('mint', 502);
 const refresh = await read();
 assert.equal(refresh.code, 1);
 assert.equal(refresh.stdout, '');
 responses.clear();
 // `business run` takes the day-long key through the real entry; the day lease is asked for on the Cloudflare exchange only, never in its body or on the bearer's mint.
 const run = await rerBusiness(['run', '--grant', 'grant_cf_1', '--', process.execPath, '-e', 'process.stdout.write(process.env.CLOUDFLARE_API_TOKEN ? "key" : "none")'], { cwd, env });
 assert.equal(run.code, 0, run.stderr); assert.match(run.stdout, /key/);
 const exchange = seen.find(request => request.url === '/api/business/executors/cloudflare-token');
 assert.equal(exchange.headers['rer-cloudflare-lease-max-seconds'], '86400');
 assert.deepEqual(Object.keys(JSON.parse(exchange.body)).sort(), ['grant_id', 'lease_id']);
 assert.equal(seen.find(request => request.url === '/api/business/executors/token').headers['rer-cloudflare-lease-max-seconds'], undefined);
 // A flag spelled in snake_case is the kebab-case flag, with a space or =; a name that is neither is refused with the kebab form to use.
 for (const flags of [['--grant_id', 'g1'], ['--grant_id=g1'], ['--grant-id', 'g1']]) {
  const spelled = await rerBusiness(['call', 'read_handover', ...flags, '--json'], { cwd, env });
  assert.equal(spelled.code, 0, spelled.stderr);
  assert.deepEqual(JSON.parse(spelled.stdout).got, { grant_id: 'g1' });
 }
 const upper = await rerBusiness(['call', 'read_handover', '--Grant_Id', 'g1'], { cwd, env });
 assert.equal(upper.code, 2); assert.match(upper.stderr, /Unknown flag --Grant_Id\. Use --grant-id\./);
 const twice = await rerBusiness(['call', 'read_handover', '--grant_id', 'a', '--grant-id', 'b'], { cwd, env });
 assert.equal(twice.code, 2); assert.match(twice.stderr, /Repeated flag --grant-id/);
 // A request reply names the agent the starter selected for the command, once the Business declares agent_kind for it.
 const reply = async (selected, flags = []) => {
  const before = replies.length, sent = await rerBusiness(['call', 'request.reply', '--request-id', 'r1', '--session', 's1', '--state', 'done', '--words', 'Done.', ...flags, '--json'], { cwd, env: { ...env, ...selected } });
  assert.equal(sent.code, 0, sent.stderr);
  return replies.slice(before).map(args => args.agent_kind ?? null);
 };
 assert.deepEqual(await reply({ RER_AGENT_KIND: 'claude' }), [null]);
 tools.push({ name: 'request.reply', inputSchema: { type: 'object', properties: { request_id: { type: 'string' }, agent_kind: { type: 'string', enum: ['codex', 'claude'] } } } });
 assert.deepEqual(await reply({ RER_AGENT_KIND: 'claude' }), ['claude']);
 assert.deepEqual(await reply({ RER_AGENT_KIND: 'codex' }, ['--agent-kind', 'claude']), ['codex']);
 assert.deepEqual(await reply({}), [null]);
 assert.deepEqual(await reply({ RER_AGENT_KIND: 'pool' }), [null]);
 expireReply();
 assert.deepEqual(await reply({ RER_AGENT_KIND: 'codex' }), ['codex', 'codex']);
 assert.deepEqual(replies.at(-1), replies.at(-2));

 const profile = { task_id: 'profile_1', kind: 'signup.profile', runner: 'executor', state: 'ready' };
 tasks.push({ task_id: 'plan_1', kind: 'plan.review', runner: 'owner', state: 'ready' }, profile);
 const assigned = await rerBusiness(['next'], { cwd, env });
 assert.equal(assigned.code, 0, assigned.stderr);
 assert.match(assigned.stdout, /profile set --profile @FILE/);
 tasks.pop();
 tasks.push({ task_id: 'scan_1', kind: 'discover.local', runner: 'executor', state: 'ready' });
 const scan = await rerBusiness(['next'], { cwd, env });
 assert.equal(scan.code, 0, scan.stderr);
 assert.match(scan.stdout, /Ready for run:.*business run --once/, 'show runnable work before an owner review');
 assert.doesNotMatch(scan.stdout, /assigned plan.review/);
 tasks.pop();
 const reserved = await rerBusiness(['next'], { cwd, env });
 assert.equal(reserved.code, 0, reserved.stderr);
 assert.match(reserved.stdout, /assigned plan.review .* to the owner/);
 tasks.pop();
 // npm can discover the home again from this folder, with its original cache.
 const npmCache = join(root, 'npm cache');
 const npm = { ...env, npm_command: 'exec', npm_lifecycle_event: 'npx' };
 const withCache = { ...npm, npm_config_cache: npmCache };
 // Next commands name the running launcher pinned: @latest can name a version npm cannot install yet.
 const launcherVersion = JSON.parse(await readFile(new URL('../global/package.json', import.meta.url), 'utf8')).version;
 const released = `@runeditrun/rer@${launcherVersion}`;
 const suppliedVersion = `${launcherVersion}-launcher`;
 for (const [directory, settings, prefix, entry] of [
  [cwd, env, `RER_HOME=${folderHome} ${rer}`],
  [cwd, npm, `npx -y -- ${released}`],
  [cwd, withCache, `npx -y --cache '../npm cache' -- ${released}`],
  [root, { ...withCache, RER_BUSINESS_STATE_DIR: stateDir }, `RER_BUSINESS_STATE_DIR=${stateDir} npx -y --cache 'npm cache' -- ${released}`],
  [cwd, withCache, `npx -y --cache '../npm cache' -- ${released}`, dispatcher],
  [cwd, { ...withCache, RER_LAUNCHER_VERSION: suppliedVersion }, `npx -y --cache '../npm cache' -- @runeditrun/rer@${suppliedVersion}`, dispatcher],
 ]) {
  const next = await rerBusiness(['next'], { cwd: directory, env: settings, entry });
  assert.equal(next.code, 0, next.stderr);
  const listHint = next.stdout.split('\n').find(line => line.includes(`${prefix} list`));
  assert.ok(listHint?.includes(`${prefix} business next`), next.stdout);
  if (settings.npm_command) assert.doesNotMatch(listHint, /RER_HOME=/);
 }

 // --args-file reads the arguments from an owner-only file or stdin, so sign-in data stays off the command line.
 const secret = { email: 'owner@example.test', code: 'sign-in-code-123456' }, argsPath = join(root, 'args.json');
 await writeFile(argsPath, JSON.stringify(secret), { mode: 0o600 });
 const fromFile = await rerBusiness(['call', 'read_handover', '--args-file', argsPath, '--grant_id', 'g1', '--json'], { cwd, env });
 assert.equal(fromFile.code, 0, fromFile.stderr);
 assert.deepEqual(JSON.parse(fromFile.stdout).got, { ...secret, grant_id: 'g1' });
 const fromStdin = await rerBusiness(['call', 'read_handover', '--args-file', '-', '--json'], { cwd, env, input: JSON.stringify(secret) });
 assert.equal(fromStdin.code, 0, fromStdin.stderr);
 assert.deepEqual(JSON.parse(fromStdin.stdout).got, secret);

 await checkCallInput({ cwd, env, seen, tools });
 await checkReplyCatalog({ cwd, env, responses, replies });
 await checkMixedReplies({ cwd, env, responses });
 await checkCallReceipts({ cwd, env, responses });
 await checkBridgeIds({ cwd, env, responses });

 // A proposal must survive the first JSON read intact, including on the stdio bridge.
 const proposal = amount => String.raw`{"policy_revision":{"document":{"rules":[{},{"max_per_d\u0061y":{"am\u006funt":${amount}}}]}}}`;
 const report = ['call', 'session.report'];
 const before = seen.length;
 const rounded = proposal('2.00000000000000001');
 for (const need of [rounded, proposal('1.5'), proposal('-1'), proposal('9007199254740992')]) {
  const refused = await rerBusiness([...report, '--need', need], { cwd, env });
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /exact integer .*rules\[1\]\.max_per_day\.amount/);
 }
 const repeated = `{"need":${proposal('2,"amount":3')}}`;
 assert.equal((await rerBusiness([...report, '--args-file', '-'], { cwd, env, input: repeated })).code, 2);
 const input = `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"session.report","arguments":{"need":${rounded}}}}\n`;
 const rpc = JSON.parse((await rerBusiness(['mcp'], { cwd, env, input })).stdout);
 assert.deepEqual([rpc.id, rpc.error.code], [7, -32602]);
 assert.match(rpc.error.message, /exact integer .*rules\[1\]\.max_per_day\.amount/);
 assert.equal(seen.length, before);
 const exact = await rerBusiness([...report, '--args', `{"need":${proposal('20e-1')}}`, '--json'], { cwd, env });
 assert.equal(exact.code, 0, exact.stderr);
 assert.deepEqual(JSON.parse(exact.stdout).got.need, JSON.parse(proposal('2')));

 await chmod(argsPath, 0o644);
 const open = await rerBusiness(['call', 'read_handover', '--args-file', argsPath], { cwd, env });
 assert.equal(open.code, 2); assert.ok(open.stderr.includes(`chmod 600 '${argsPath}'`), open.stderr);
 assert.ok(!open.stderr.includes(secret.code) && !open.stdout.includes(secret.code));
 await chmod(argsPath, 0o600);
 for (const [flags, input, message] of [
  [['--args-file', join(root, 'none.json')], undefined, /No file at .*none\.json/],
  [['--args-file', '-'], '{"email":', /stdin is not valid JSON/],
  [['--args-file', argsPath, '--args', '{}'], undefined, /both by --args and by --args-file/],
  [['--args-file', argsPath, '--email', 'x'], undefined, /email is given both as a flag and in --args or --args-file/],
 ]) {
  const refused = await rerBusiness(['call', 'read_handover', ...flags], { cwd, env, input });
  assert.equal(refused.code, 2, refused.stderr); assert.match(refused.stderr, message);
 }

 const disconnected = await rerBusiness(['disconnect'], { cwd, env });
 assert.equal(disconnected.code, 0, disconnected.stderr);
 assert.ok(seen.some(request => request.method === 'DELETE' && request.bearer === `Bearer ${credential}`));
 await assert.rejects(stat(stateDir), { code: 'ENOENT' });

 // A transport failure has one diagnostic with its origin and cause, never an instruction to resend.
 const closed = createServer(); await new Promise(resolve => closed.listen(0, '127.0.0.1', resolve));
 const nowhere = `http://127.0.0.1:${closed.address().port}`; await new Promise(resolve => closed.close(resolve));
 const offline = await rerBusiness(['connect', '--business', 'biz_1', '--origin', nowhere, '--timeout', '30'], { cwd, env });
 assert.equal(offline.code, 69);
 assert.equal(offline.stdout, '');
 assert.ok(offline.stderr.includes(nowhere));
 assert.match(offline.stderr, /ECONNREFUSED/);
 for (const result of [offline, failed, torn, textOnly]) {
  assert.equal(result.stderr.trim().split('\n').length, 1);
  assert.doesNotMatch(result.stderr, /try again|run .*again|retry/i);
  assert.match(result.stderr, /unknown|unconfirmed/i);
  assert.match(result.stderr, /check .*state|reconcile/i);
 }
 assert.doesNotMatch(denied.stderr, /unknown|unconfirmed/i);
 await assert.rejects(stat(stateDir), { code: 'ENOENT' });

 // No folder named and a Keychain that refuses (Codex's sandbox answers 161): the owner-only file in ~/.rer/business, said once.
 const home = { HOME: join(root, 'fallback') }, said = [], handle = credentialHandle(origin, 'biz_2');
 const refusing = async (binary, args) => args[0] === 'find-generic-password' ? { code: 44, stdout: '', stderr: '' } : { code: 161, stdout: '', stderr: 'security: SecKeychainItemCreateFromContent: Operation not permitted' };
 const store = createCredentialStore({ platform: 'darwin', env: home, run: refusing, say: line => said.push(line) });
 await store.check();
 await store.set(handle, credential);
 const kept = join(home.HOME, '.rer', 'business', 'credentials');
 assert.equal(said.length, 1);
 assert.match(said[0], /^Business keeps this computer's credential in an owner-only file in .*, because OS credential storage is not available here: macOS Keychain refused the write \(Operation not permitted\)\.$/);
 assert.ok(said[0].includes(kept));
 assert.deepEqual([store.location, await mode(kept), await mode(join(kept, (await readdir(kept))[0]))], [kept, 0o700, 0o600]);
 assert.equal(await createCredentialStore({ platform: 'darwin', env: home, run: refusing }).get(handle), credential);
 await createCredentialStore({ platform: 'darwin', env: home, run: refusing }).delete(handle);
 assert.deepEqual(await readdir(kept), []);

 // Someone already paired in the Keychain still reads, and no folder is created for it.
 const paired = { HOME: join(root, 'paired') };
 const keychain = async (binary, args) => args[0] === 'find-generic-password' ? { code: 0, stdout: 'bz_device_' + 'k'.repeat(43) + '\n', stderr: '' } : assert.fail('only a read was expected');
 assert.equal(await createCredentialStore({ platform: 'darwin', env: paired, run: keychain }).get(handle), 'bz_device_' + 'k'.repeat(43));
 await assert.rejects(stat(paired.HOME), { code: 'ENOENT' });

 // --timeout with no approval: the deadline passes between polls, exit 75, the same code kept.
 const idle = await platform(t, { approve: false }), idleEnv = { ...env, RER_BUSINESS_STATE_DIR: join(root, 'idle') };
 for (const run of [1, 2]) {
  const waiting = await rerBusiness(['connect', '--business', 'biz_1', '--origin', idle.origin, '--timeout', '2'], { cwd, env: idleEnv });
  assert.equal(waiting.code, 75, waiting.stdout + waiting.stderr);
  assert.match(waiting.stdout, /^Code: WDJB-MJHT$/m);
  assert.match(waiting.stderr, /Run this same command again to keep waiting \(same code\)\./);
  assert.ok(idle.polls() >= run, 'it polled while waiting');
 }
 await assert.rejects(stat(join(idleEnv.RER_BUSINESS_STATE_DIR, 'credentials')), { code: 'ENOENT' });

 // The owner's Approve lands while a poll is in flight at the deadline: the poll goes out about 1 s in and is answered
 // about 3.5 s in, 1.5 s past a 2 s --timeout. Production 9f912c98 consumed that approval while rer dropped the answer.
 const late = await platform(t, { holdMs: 2_500 }), lateEnv = { ...env, RER_BUSINESS_STATE_DIR: join(root, 'late') };
 const lateArgs = ['connect', '--business', 'biz_1', '--origin', late.origin, '--timeout', '2'], lateCredentials = join(lateEnv.RER_BUSINESS_STATE_DIR, 'credentials');
 const answered = await rerBusiness(lateArgs, { cwd, env: lateEnv });
 await late.approved;
 assert.equal(answered.code, 0, answered.stdout + answered.stderr);
 assert.ok(answered.stdout.includes(`Approved. Device credential stored in ${lateCredentials}.`), answered.stdout);
 const lateFiles = await readdir(lateCredentials);
 assert.equal(lateFiles.length, 1);
 assert.equal(await mode(join(lateCredentials, lateFiles[0])), 0o600);
 assert.equal(await readFile(join(lateCredentials, lateFiles[0]), 'utf8'), late.credential);
 const again = await rerBusiness(lateArgs, { cwd, env: lateEnv });
 assert.equal(again.code, 0, again.stdout + again.stderr);
 assert.doesNotMatch(again.stdout + again.stderr, /pairing_used|Code:/);
 assert.match(again.stdout, /This computer is connected to Business at /);
 assert.equal(late.polls(), 1, 'the next run did not poll a used pairing');

 // Codex with Full access (no CODEX_SANDBOX) runs the steps door's own line: npx makes .rer-home/npm here and names it
 // in npm_config_cache, so connect keeps the pairing in that folder home and a later call here or below reads it.
 const full = await platform(t), company = join(root, 'company');
 const fullEnv = { PATH: process.env.PATH, HOME: join(root, 'full-home'), npm_config_cache: join(company, '.rer-home', 'npm') };
 await mkdir(join(company, '.rer-home', 'npm'), { recursive: true }); await mkdir(join(company, 'seed'));
 const steps = await rerBusiness(['connect', '--business', 'biz_1', '--origin', full.origin, '--timeout', '30'], { cwd: company, env: fullEnv });
 assert.equal(steps.code, 0, steps.stderr);
 assert.ok(steps.stdout.includes(`Approved. Device credential stored in ${join(company, '.rer-home', 'business', 'credentials')}.`), steps.stdout);
 const below = await rerBusiness(['call', 'read_handover', '--json'], { cwd: join(company, 'seed'), env: fullEnv });
 assert.equal(below.code, 0, below.stderr);
 await assert.rejects(stat(fullEnv.HOME), { code: 'ENOENT' });
 // 0.2.176 kept a first connect made here or below in ~/.rer/business beside the .rer-home. Such a pairing is read where
 // it is, named in one line: no second arrival for the owner, and no credential copied into the folder.
 const split = await platform(t), splitFolder = join(root, 'split');
 const splitEnv = { PATH: process.env.PATH, HOME: join(root, 'split-home'), npm_config_cache: join(splitFolder, '.rer-home', 'npm') };
 const kept176 = join(splitEnv.HOME, '.rer', 'business');
 await mkdir(join(splitFolder, 'seed'), { recursive: true });
 const first = await rerBusiness(['connect', '--business', 'biz_1', '--origin', split.origin, '--timeout', '30'], { cwd: join(splitFolder, 'seed'), env: { ...splitEnv, RER_BUSINESS_STATE_DIR: kept176 } });
 assert.equal(first.code, 0, first.stderr);
 await mkdir(join(splitFolder, '.rer-home', 'npm'), { recursive: true });
 const later = await rerBusiness(['call', 'read_handover', '--json'], { cwd: splitFolder, env: splitEnv });
 assert.equal(later.code, 0, later.stderr);
 assert.ok(later.stderr.includes(kept176), later.stderr);
 assert.equal(split.seen.filter(request => request.url === '/api/business/executors/device-pairings').length, 1);
 await assert.rejects(stat(join(splitFolder, '.rer-home', 'business', 'credentials')), { code: 'ENOENT' });
 // The pairing reports the agent that answers for the computer, which the Business names beside every reply: --agent
 // names it over any marker, else the one agent running the command; two markers refuse before anything is sent.
 const { origin: agentOrigin, seen: agentSeen } = await platform(t, { approve: false });
 const starts = () => agentSeen.filter(request => request.url === '/api/business/executors/device-pairings');
 let count = 0;
 const pair = async (extra, args = []) => {
  const cwd = join(root, `agent-${++count}`), state = join(cwd, '.rer-business');
  await mkdir(cwd);
  const env = { PATH: process.env.PATH, HOME: join(root, 'agent-home'), RER_BUSINESS_STATE_DIR: state, RER_BUSINESS_CREDENTIAL_DIR: join(state, 'credentials'), ...extra };
  const before = starts().length, result = await rerBusiness(['connect', '--business', 'biz_1', '--origin', agentOrigin, '--timeout', '0', ...args], { cwd, env });
  return { ...result, reported: starts().slice(before).map(request => JSON.parse(request.body).agent_kind) };
 };
 // A fresh Claude Code connection and a fresh Codex connection, each run by its own agent.
 const claude = await pair({ CLAUDECODE: '1' });
 assert.equal(claude.code, 75, claude.stderr);
 assert.deepEqual(claude.reported, ['claude']);
 assert.deepEqual((await pair({ CODEX_THREAD_ID: 'thread', CODEX_SANDBOX: 'seatbelt' })).reported, ['codex']);
 // A starter's installer names its agent; a marker inherited from whatever launched it does not change that.
 assert.deepEqual((await pair({ CODEX_THREAD_ID: 'thread' }, ['--agent', 'claude'])).reported, ['claude']);
 assert.deepEqual((await pair({ CLAUDECODE: '1', CODEX_THREAD_ID: 'thread' }, ['--agent', 'codex'])).reported, ['codex']);
 // A starter whose ordered connections are of both kinds pairs as a pool; each reply then names its own agent.
 assert.deepEqual((await pair({ CLAUDECODE: '1' }, ['--agent', 'pool'])).reported, ['pool']);
 // One agent inside the other: rer cannot tell which answers, so nothing is sent.
 const nested = await pair({ CLAUDECODE: '1', CODEX_THREAD_ID: 'thread' });
 assert.equal(nested.code, 1);
 assert.match(nested.stderr, /--agent claude, --agent codex or --agent other/);
 assert.deepEqual(nested.reported, []);
 // CODEX_HOME is a user setting any agent inherits: with no marker the computer is another agent.
 assert.deepEqual((await pair({ CODEX_HOME: join(root, 'codex-home') })).reported, ['other']);
 const unknown = await pair({}, ['--agent', 'gemini']);
 assert.equal(unknown.code, 2);
 assert.deepEqual(unknown.reported, []);
});
