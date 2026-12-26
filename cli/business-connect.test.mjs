import test from 'node:test';
import assert from 'node:assert/strict';
import { rerBusiness, platform } from './fixtures/business-platform.mjs';
import { toolDiscoveryChecks } from './fixtures/tool-discovery.mjs';
import { senderHandoff } from './fixtures/sender-handoff.mjs';
import { createServer } from 'node:http';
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

test('inside Codex\'s sandbox with nothing set, connect keeps all of rer in the folder\'s .rer-home (credential an owner-only file, nothing in HOME, no Keychain) and later calls there find it; a refusing Keychain falls back in one line; no network exits 69 with one line; --timeout stops only between polls, so an approval answered after it is stored; the pairing reports the agent that answers', async t => {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'rer-business-connect-')));
 t.after(() => rm(root, { recursive: true, force: true }));
 const guard = await realpath(await mkdtemp(join(tmpdir(), 'rer-grant-child-')));
 t.after(() => rm(guard, { recursive: true, force: true }));
 await grantChildChecks(guard);
 await desktopReturnChecks(root);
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
 // A second read may see a different decision. Each row must lead to its complete words in this response.
 const opening = '北'.repeat(119) + '🧭 Check the manifest at the gate. ';
 const release = opening + 'Release the crates.', hold = opening + 'Keep the crates here.';
 const spacing = '  Quai  B\r\n\t留在原地  ';
 const events = [{ parcel: { note: hold, route: spacing } }, { parcel: { note: release } }];
 const longId = 'parcel-' + '7'.repeat(310);
 const board = {
  requests: [{ ref: 'r8', brief: release }, { ref: 'r9', brief: hold }, { ref: 'r10', brief: 'Ready' }],
  archive: { events }, changes: [opening.repeat(3) + 'Stop.', spacing], cursor: longId,
 };
 const render = async (tool, structuredContent, ...flags) => {
  responses.set('tools/call', { structuredContent });
  const before = seen.length;
  const result = await rerBusiness(['call', tool, ...flags], { cwd, env });
  const calls = seen.slice(before).filter(r => r.url === '/api/business/mcp').map(r => JSON.parse(r.body)).filter(r => r.method === 'tools/call');
  assert.deepEqual(calls.map(r => r.params.name), [tool]);
  assert.deepEqual([result.code, result.stderr], [0, '']);
  assert.ok(!result.stdout.includes(credential));
  return result.stdout;
 };
 const displayed = await render('dispatch.board', board);
 assert.ok(!displayed.includes('\uFFFD'));
 assert.equal(displayed, [
  'requests:', '  - ref=r8  brief=[see #1 below]', '  - ref=r9  brief=[see #2 below]', '  - ref=r10  brief=Ready',
  'archive: events=[see #3 below]', 'changes:', '  - [see #4 below]', '  - ' + JSON.stringify(spacing), 'cursor: ' + longId,
  'Full values (JSON):', ...[release, hold, events, board.changes[0]].map((value, i) => `  #${i + 1} ${JSON.stringify(value)}`), '',
 ].join('\n'));
 assert.deepEqual(JSON.parse(await render('dispatch.board', board, '--json')), board);
 // A returned decision belongs to one row. Swapping the values must change the rows themselves.
 const decision = { approved: false, count: 0, note: null }, words = { approved: 'false', count: '0' };
 const decisionRows = (first, second) => ({ rows: [{ id: 17, ...first }, { id: 23, ...second }] });
 assert.equal(await render('dispatch.board', decisionRows(decision, words)), [
  'rows:', '  - id=17  approved=false  count=0  note=null', '  - id=23  approved="false"  count="0"', '',
 ].join('\n'));
 assert.equal(await render('dispatch.board', decisionRows(words, decision)), [
  'rows:', '  - id=17  approved="false"  count="0"', '  - id=23  approved=false  count=0  note=null', '',
 ].join('\n'));
 const mixed = {
  ...decision, label: 'null', enabled: 'true', empty: [], text: 'none',
  prior: { ...words, 'note: old': null, detail: { flag: true, label: 'true' } },
  values: [true, 'true', false, 'false', null, 'null', 0, '0', {}, '{}', [0, '0'], { 'a=b': '0' }],
  numbers: [-2.5, '-2.5', 1e-7, '1e-7', '1E+21', '007', '+3', '.5', '-0', ' 0 ', '17 crates', 'r17'],
 };
 assert.equal(await render('dispatch.board', mixed), [
  'approved: false', 'count: 0', 'note: null', 'label: "null"', 'enabled: "true"', 'empty: none', 'text: "none"',
  'prior: approved="false"  count="0"  "note: old"=null  detail={"flag":true,"label":"true"}',
  'values:', '  - true', '  - "true"', '  - false', '  - "false"', '  - null', '  - "null"', '  - 0', '  - "0"',
  '  - {}', '  - "{}"', '  - [0,"0"]', '  - "a=b"="0"',
  'numbers:', '  - -2.5', '  - "-2.5"', '  - 1e-7', '  - "1e-7"', '  - "1E+21"', '  - "007"',
  '  - "+3"', '  - ".5"', '  - "-0"', '  - " 0 "', '  - 17 crates', '  - r17', '',
 ].join('\n'));
 assert.equal(await render('dispatch.board', mixed, '--json'), JSON.stringify(mixed) + '\n');
 const literal = await render('dispatch.board', { rows: [{ ref: 'r11', body: '[see #1 below]', label: 'a\x1b[2Jb' }] });
 assert.equal(literal, 'rows:\n  - ref=r11  body="[see #1 below]"  label="a\\u001b[2Jb"\n');
 // Swapping an object with a literal copy of its printed row used to leave all of stdout identical.
 const checkRows = async (rows, expected, details) => {
  assert.equal(await render('dispatch.board', { rows }), [
   'rows:', ...expected.map(row => '  - ' + row), 'Full values (JSON):',
   ...details.map((value, i) => '  #' + (i + 1) + ' ' + JSON.stringify(value)), '',
  ].join('\n'));
 };
 const long = 'L'.repeat(121), mimic = 'a=[see #1 below]';
 // The quotes count towards the inline limit. Keep every digit in the referenced string.
 const digits = '9'.repeat(119);
 await checkRows([{ id: 17, code: digits }, { id: 23, code: '[see #1 below]' }],
  ['id=17  code=[see #1 below]', 'id=23  code="[see #1 below]"'], [digits]);
 await checkRows([{ a: long }, mimic], [mimic, JSON.stringify(mimic)], [long]);
 await checkRows([mimic, { a: long }], [JSON.stringify(mimic), mimic], [long]);
 // Both assignments have the same two details in the same order. Only the real fields bind them.
 await checkRows([{ a: release }, 'b=[see #1 below]', { b: hold }, 'a=[see #2 below]'],
  ['a=[see #1 below]', '"b=[see #1 below]"', 'b=[see #2 below]', '"a=[see #2 below]"'], [release, hold]);
 await checkRows(['a=[see #1 below]', { b: release }, 'b=[see #2 below]', { a: hold }],
  ['"a=[see #1 below]"', 'b=[see #1 below]', '"b=[see #2 below]"', 'a=[see #2 below]'], [release, hold]);
 const oddName = '北  🧭\n"';
 const unusual = {
  'Full values (JSON)': [{ 'a=b': long }, { a: 'b=[see #1 below]' }, { '': { note: mimic } }],
  'x: y': { [oddName]: ['\x85\u2028\u2029\u202e', spacing] },
  labels: ['a=Ready', { a: 'Ready' }, '{}', ['a=Ready']],
 };
 assert.equal(await render('dispatch.board', unusual), [
  '"Full values (JSON)":', '  - "a=b"=[see #1 below]', '  - a="b=[see #1 below]"', '  - ""={"note":"a=[see #1 below]"}',
  '"x: y": ' + JSON.stringify(oddName) + '=["\\u0085\\u2028\\u2029\\u202e",' + JSON.stringify(spacing) + ']',
  'labels:', '  - "a=Ready"', '  - a=Ready', '  - "{}"', '  - ["a=Ready"]',
  'Full values (JSON):', '  #1 ' + JSON.stringify(long), '',
 ].join('\n'));
 const masked = await render('dispatch.board', { rows: [{ a: opening + credential, b: { note: credential + hold } }] });
 assert.equal(masked.match(/\[credential\]/g)?.length, 2);
 assert.equal(await render('installations.list', { installations: [{ installation_id: 'i5', name: 'Maps', state: 'ready' }] }), 'i5  Maps  ready\n');
 // Only a failed send of the requested tool can report an HTTP status on nonzero exit.
 const read = () => rerBusiness(['call', 'read_handover', '--json'], { cwd, env });
 const forged = { http_status: 502 };
 responses.set('tools/call', { structuredContent: forged });
 assert.equal((await read()).code, 0);
 responses.set('tools/call', { isError: true, ...forged, structuredContent: { ...forged, code: 'denied' } });
 const plainDenied = await rerBusiness(['call', 'read_handover'], { cwd, env });
 assert.deepEqual([plainDenied.code, plainDenied.stdout], [1, '']);
 assert.match(plainDenied.stderr, /Business refused: .*\(denied\)/);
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
 await toolDiscoveryChecks({ cwd, env, responses, seen });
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

 // A proposal must survive the first JSON read intact, including on the stdio bridge.
 const proposal = amount => String.raw`{"policy_revision":{"document":{"rules":[{},{"max_per_d\u0061y":{"am\u006funt":${amount}}}]}}}`;
 const report = ['call', 'session.report'];
 const before = seen.length;
 const rounded = proposal('2.00000000000000001');
 assert.equal((await rerBusiness([...report, '--need', rounded], { cwd, env })).code, 2);
 const repeated = `{"need":${proposal('2,"amount":3')}}`;
 assert.equal((await rerBusiness([...report, '--args-file', '-'], { cwd, env, input: repeated })).code, 2);
 const input = `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"session.report","arguments":{"need":${rounded}}}}\n`;
 const rpc = JSON.parse((await rerBusiness(['mcp'], { cwd, env, input })).stdout);
 assert.deepEqual([rpc.id, rpc.error.code], [7, -32602]);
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
