import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';
import { productionSender } from './fixtures/production-sender.mjs';
import { main } from './main.mjs';
import { main as ownerKit } from '../modules/deploy-kit/owner-cli.mjs';
import { saveState, credentialHandle } from './business/state.mjs';
import { createCredentialStore } from './business/keychain.mjs';
import { createMailSender, createOwnerRelaySender, MailValidationError } from '../modules/mail/index.mjs';

// The platform is the network edge: a Business door that answers read_handover and mail.sender as the platform does.
function businessDoor(origin, keyFor) {
 const calls = [], senders = [];
 const rpc = (id, result) => Response.json({ jsonrpc: '2.0', id, result });
 const fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (url.pathname === '/api/business/executors/token') return Response.json({ access_token: 'bz_task_' + 'a'.repeat(43), token_type: 'Bearer', audience: `${origin}/api/business/mcp`, task_id: null, expires_in: 300, expires_at: new Date(Date.now() + 300_000).toISOString() });
  assert.equal(url.pathname, '/api/business/mcp');
  if (body.method === 'initialize') return rpc(body.id, { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'business' } });
  if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
  calls.push(body.params);
  if (body.params.name === 'read_handover') return rpc(body.id, { isError: false, structuredContent: { owner_email: 'owner@clinic.test', ...(senders.listed && { mail_senders: senders }) } });
  if (senders.lost) return Response.json({ error: senders.lost }, { status: 502 });
  return rpc(body.id, { isError: false, structuredContent: { tool: body.params.arguments.tool, address: body.params.arguments.address, recipient: 'owner@clinic.test', replaced: false,
   settings: { MAIL_PROVIDER: 'rer', MAIL_FROM: productionSender, MAIL_RELAY_URL: `${origin}/api/managed-mail/send`, TEXT_RELAY_URL: `${origin}/api/managed-mail/text`, MAIL_SUBSCRIBE_SITE_KEY: '0x4AAAAAAAsubscribeFixture' }, secret: { MAIL_API_KEY: keyFor(calls.filter(call => call.name === 'mail.sender').length) } } });
 };
 return { calls, fetch, senders };
}

// Seed the existing Worker's bindings without creating a different deployment.
// The secret list, settings and serving version describe the same snapshot.
function setHeldSecrets({ state }, secrets, defaults = {}) {
 state.secrets = secrets;
 for (const target of [state.settings, state.version?.resources]) {
  if (!target) continue;
  const held = target.bindings.filter(row => row.type !== 'secret_text' && !Object.hasOwn(defaults, row.name));
  target.bindings = [...held, ...secrets.map(({ name }) => ({ name, type: 'secret_text' })),
   ...Object.entries(defaults).map(([name, text]) => ({ name, type: 'plain_text', text }))];
 }
}

test('rer deploy gives the Worker the Cron Triggers wrangler declares and gets owner-only relay mail from the connected Business, keeps both on redeploy, replaces a dead key, never replaces a sender of another Worker, says mail is off without one, and turns mail on later in one checked secret change', async t => {
 const f = await deployProviderFixture(t, { originVar: 'AUTH_ORIGIN', publicOriginSetting: 'PUBLIC_ORIGIN', vars: { MAIL_PROVIDER: 'resend' }, r2: [], publicSettings: ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL'], secrets: ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY'].map(name => ({ binding: name, environment: name, optional: true })) });
 // A seed may wrap ownerDeploy and copy both of its public properties.
 const wrapped = await deployProviderFixture(t, { vars: { MAIL_PROVIDER: 'none' }, r2: [] });
 await writeFile(join(wrapped.root, 'adapter.mjs'), `
 import { writeFile } from 'node:fs/promises';
 import { join } from 'node:path';
 import { ownerDeploy } from '@runeditrun/rer/deploy';
 const lifecycle = { run: async () => {}, settings: {}, hooks: {}, mailOffSignIn: 'rer signin' };
 const builtin = ownerDeploy('deploy.json', lifecycle);
 const wrapper = Object.assign(async ({ root }) => {
  await writeFile(join(root, 'WRAPPER_RAN'), 'yes');
  throw new Error('seed wrapper ran');
 }, builtin);
 export const commandAdapter = { ...lifecycle, deploy: wrapper };
 `);
 await mkdir(join(wrapped.root, 'node_modules/@runeditrun'), { recursive: true });
 await symlink(dirname(fileURLToPath(import.meta.resolve('rer-legacy-fixture/package.json'))), join(wrapped.root, 'node_modules/@runeditrun/rer'));
 const wrapperOutput = [];
 const capture = [process.stdout, process.stderr].map(stream => t.mock.method(stream, 'write', chunk => { wrapperOutput.push(String(chunk)); return true; }));
 try {
  assert.equal(await wrapped.run(), 1, wrapperOutput.join(''));
  assert.equal(await readFile(join(wrapped.root, 'WRAPPER_RAN'), 'utf8'), 'yes');
  assert.equal(Boolean(wrapped.provider.state.version?.id), false);
 } finally { for (const spy of capture) spy.mock.restore(); }
 await writeFile(join(f.root, 'adapter.mjs'), `
 import {ownerDeploy} from ${JSON.stringify(new URL('./deploy.mjs', import.meta.url).href)};
 const lifecycle = {run: async () => {}, settings: {}, hooks: {}};
 export const commandAdapter = {...lifecycle, mailOffSignIn: 'rer signin', deployDeclaration: 'deploy.json', deploy: ownerDeploy('factory-default.json', lifecycle)};
 `);
 // Source config still works when the build lacks a triggers declaration.
 const crons = ['*/15 * * * *', '0 8 * * *'], schedules = () => f.provider.state.schedules.map(item => item.cron).sort();
 await writeFile(join(f.root, 'wrangler.jsonc'), `{\n // the seed's own schedule\n "triggers": { "crons": ${JSON.stringify(crons)} },\n}\n`);
 execFileSync('git', ['add', 'wrangler.jsonc'], { cwd: f.root });
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'mail-less sign-in'], { cwd: f.root });
 const home = await mkdtemp(join(tmpdir(), 'rer-business-'));
 t.after(() => rm(home, { recursive: true, force: true }));
 await mkdir(join(home, 'credentials'), { mode: 0o700 });
 const names = ['RER_BUSINESS_STATE_DIR', 'RER_BUSINESS_CREDENTIAL_DIR', 'MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY', 'TEXT_RELAY_URL', 'MAIL_SUBSCRIBE_SITE_KEY', 'PUBLIC_ORIGIN'], before = names.map(name => [name, process.env[name]]);
 t.after(() => { for (const [name, value] of before) value === undefined ? delete process.env[name] : process.env[name] = value; });
 Object.assign(process.env, { RER_BUSINESS_STATE_DIR: join(home, 'state'), RER_BUSINESS_CREDENTIAL_DIR: join(home, 'credentials') });
 for (const name of ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY', 'TEXT_RELAY_URL', 'MAIL_SUBSCRIBE_SITE_KEY', 'PUBLIC_ORIGIN']) delete process.env[name];
 const origin = 'https://business.example.test', keyFor = count => String(count).padStart(43, 'k'), key = keyFor(1), door = businessDoor(origin, keyFor);
 let discardScheduleWrite = false, scheduleReads, clock = 0;
 const now = performance.now.bind(performance);
 t.mock.method(performance, 'now', () => now() + clock);
 let uploadedVersion, notChosen = true;
 globalThis.fetch.mock.mockImplementation(async (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (init.method === 'PUT' && url.searchParams.get('bindings_inherit') === 'strict') {
   const { bindings } = JSON.parse(await init.body.get('metadata').text());
   uploadedVersion = bindings.find(binding => binding.name === 'RER_DEPLOY_VERSION');
  }
  // A Business that lends its hosting account refuses a tool that is not in its proposal, in its own words.
  if (notChosen && url.pathname.endsWith('/assets-upload-session'))
   return Response.json({ error: 'This tool is not in the proposal of this Business.', code: 'managed_cloudflare_scope' }, { status: 403 });
  if (discardScheduleWrite && init.method === 'PUT' && url.pathname.endsWith('/schedules'))
   return Response.json({ success: true, errors: [], result: { schedules: JSON.parse(init.body) } });
  // The list still shows the set from before the write for its next reads.
  if (scheduleReads && url.pathname.endsWith('/schedules')) {
   if (init.method === 'PUT') scheduleReads.earlier = f.provider.state.schedules;
   else if (scheduleReads.earlier && scheduleReads.stale-- > 0) return Response.json({ success: true, errors: [], result: { schedules: scheduleReads.earlier } });
  }
  // A write that never lands: each read back comes 10 s later than the last.
  if (discardScheduleWrite && url.pathname.endsWith('/schedules')) clock += 10_000;
  return url.origin === origin ? door.fetch(url, init) : f.provider.fetch(input, init);
 });
 const output = [];
 for (const stream of [process.stdout, process.stderr]) t.mock.method(stream, 'write', chunk => { output.push(String(chunk)); return true; });
 const deploy = async (...flags) => { output.length = 0; const code = await f.run(...flags); return { code, text: output.join('') }; };
 const scheduleWrites = () => f.provider.state.writes.filter(({ path }) => path.endsWith('/schedules')).length;
 const held = () => Object.fromEntries(f.provider.state.secrets.map(({ name, value }) => [name, value]));

 const outside = await deploy();
 assert.notEqual(outside.code, 0, outside.text);
 assert.match(outside.text, /The Business refused POST [^:]*: This tool is not in the proposal of this Business\. \(managed_cloudflare_scope\)/);
 assert.doesNotMatch(outside.text, /Cloudflare token|token-scope-missing/);
 notChosen = false;

 // Not connected to a Business: one line says mail is off, and the deploy goes out with MAIL_PROVIDER=none.
 const off = await deploy();
 assert.equal(off.code, 0, off.text);
 assert.equal(held().MAIL_PROVIDER, 'none');
 assert.equal(door.calls.length, 0);
 assert.deepEqual(schedules(), crons.toSorted());
 assert.match(off.text, /two hours to start its first scheduled run/);
 const firstVersion = f.provider.state.version.id, written = scheduleWrites();

 // The uploaded build can declare its schedule without a source declaration.
 const built = join(f.root, 'dist/server/wrangler.json');
 await writeFile(built, JSON.stringify({ ...JSON.parse(await readFile(built, 'utf8')), triggers: { crons } }));
 await writeFile(join(f.root, 'wrangler.jsonc'), '{}');
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'build owns the schedule'], { cwd: f.root });

 // Connected: the deploy asks the door once for this tool's sender and the Worker holds the relay settings and key.
 await saveState({ version: 1, credentialVersion: 2, origin, businessId: 'biz_1', executorId: 'exe_1', vendorHandles: [], awakeConsent: false });
 await createCredentialStore().set(credentialHandle(origin, 'biz_1'), 'bz_device_' + 'd'.repeat(43));
 // A malformed listed setting is rejected before asking the connected Business for a sender or touching the Worker.
 const sourcePath = join(f.root, 'deploy.json'), beforeInvalid = await readFile(sourcePath, 'utf8');
 const callsBeforeInvalid = globalThis.fetch.mock.callCount();
 await writeFile(sourcePath, JSON.stringify({ ...JSON.parse(beforeInvalid), publicSettings: 'MAIL_FROM' }));
 for (const flags of [[], ['--unset-secret', 'MAIL_FROM']]) {
  const refused = await deploy(...flags);
  assert.notEqual(refused.code, 0);
  assert.match(refused.text, /invalid-public-settings/);
 }
 assert.equal(globalThis.fetch.mock.callCount(), callsBeforeInvalid);
 assert.equal(door.calls.length, 0);
 await writeFile(sourcePath, beforeInvalid);
 const on = await deploy();
 assert.equal(on.code, 0, on.text);
 const asked = door.calls.filter(call => call.name === 'mail.sender');
 assert.equal(asked.length, 1);
 assert.equal(asked[0].arguments.tool, 'fixture');
 assert.match(asked[0].arguments.address, /^https:\/\/[a-z0-9-]+\.fixture-account\.workers\.dev$/);
 // The rest of the answer (text relay, subscribe sitekey) reaches the Worker too, so its visitors can be confirmed.
 assert.deepEqual(held(), { MAIL_PROVIDER: 'rer', MAIL_FROM: productionSender, MAIL_RELAY_URL: `${origin}/api/managed-mail/send`, MAIL_API_KEY: key,
  TEXT_RELAY_URL: `${origin}/api/managed-mail/text`, MAIL_SUBSCRIBE_SITE_KEY: '0x4AAAAAAAsubscribeFixture' });
 assert.deepEqual(schedules(), crons.toSorted());
 // The new version runs on the schedules Cloudflare already lists: writing them again would cost it runs.
 assert.notEqual(f.provider.state.version.id, firstVersion);
 assert.equal(scheduleWrites(), written);
 assert.doesNotMatch(on.text, /Cron Trigger|scheduled triggers were written/);
 // The key reaches only the Worker's secret: never the output, the deploy records or the Business state.
 assert.ok(!on.text.includes(key));
 for (const folder of [join(f.root, '.rer'), home]) for (const file of await readdir(folder, { recursive: true, withFileTypes: true })) {
  if (file.isFile()) assert.ok(!(await readFile(join(file.parentPath, file.name), 'utf8')).includes(key), join(file.parentPath, file.name));
 }

 // A redeploy keeps the sender the Worker holds: asking again would replace its key.
 const again = await deploy();
 assert.equal(again.code, 0, again.text);
 assert.equal(door.calls.filter(call => call.name === 'mail.sender').length, 1);
 assert.equal(held().MAIL_API_KEY, key);

 // Even an unchanged deploy repairs a missing schedule, and trusts the GET
 // after the PUT instead of treating an HTTP success as proof.
 const liveVersion = f.provider.state.version.id;
 f.provider.state.schedules = [];
 discardScheduleWrite = true;
 const refused = await deploy();
 assert.notEqual(refused.code, 0, refused.text);
 assert.match(refused.text, /cron-readback-mismatch/);
 assert.match(refused.text, /lists none; this build declares/);
 discardScheduleWrite = false;
 // Schedules paused before the deploy: Cloudflare takes the new set and lists the paused one a little longer.
 scheduleReads = { stale: 2 };
 const paused = await deploy();
 assert.equal(paused.code, 0, paused.text);
 scheduleReads = undefined;
 assert.equal(f.provider.state.version.id, liveVersion);
 assert.deepEqual(schedules(), crons.toSorted());

 // A schedule that is listed but does not fire: written again on request, and when the version before could not run one.
 const listed = scheduleWrites();
 process.env.RER_REAPPLY_SCHEDULES = '1';
 const repaired = await deploy();
 delete process.env.RER_REAPPLY_SCHEDULES;
 assert.equal(repaired.code, 0, repaired.text);
 assert.match(repaired.text, /scheduled triggers were written\./);
 assert.deepEqual([scheduleWrites(), f.provider.state.version.id], [listed + 1, liveVersion]);
 f.provider.state.version.resources.script.handlers = ['fetch'];
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'next', '--allow-empty'], { cwd: f.root });
 const able = await deploy();
 assert.equal(able.code, 0, able.text);
 assert.equal(scheduleWrites(), listed + 2);

 // The Business lists this Worker's sender as live: the key stays. It lists none (disconnected or revoked): the key is dead and replaced.
 const address = asked[0].arguments.address, issued = () => door.calls.filter(call => call.name === 'mail.sender').length;
 door.senders.listed = true;
 door.senders.push({ tool: 'fixture', address });
 assert.equal((await deploy()).code, 0);
 assert.equal(issued(), 1);
 door.senders.length = 0;
 const replaced = await deploy();
 assert.equal(replaced.code, 0, replaced.text);
 assert.equal(issued(), 2);
 assert.equal(held().MAIL_API_KEY, keyFor(2));
 assert.ok(!replaced.text.includes(keyFor(2)));

 // A Business other than the one that issued the held key is connected now and lists no sender: the key is not dead, so it is kept.
 await saveState({ version: 1, credentialVersion: 2, origin, businessId: 'biz_2', executorId: 'exe_2', vendorHandles: [], awakeConsent: false });
 await createCredentialStore().set(credentialHandle(origin, 'biz_2'), 'bz_device_' + 'e'.repeat(43));
 assert.equal((await deploy()).code, 0);
 assert.equal(issued(), 2);
 assert.equal(held().MAIL_API_KEY, keyFor(2));
 await saveState({ version: 1, credentialVersion: 2, origin, businessId: 'biz_1', executorId: 'exe_1', vendorHandles: [], awakeConsent: false });

 // The Worker moved to its own public origin: its sender, listed at the workers.dev address, is still its own and its key stays.
 door.senders.push({ tool: 'fixture', address });
 process.env.PUBLIC_ORIGIN = 'https://clinic.example.test';
 const moved = await deploy();
 assert.equal(moved.code, 0, moved.text);
 assert.equal(issued(), 2);
 assert.equal(held().MAIL_API_KEY, keyFor(2));
 assert.ok(!moved.text.includes('no longer live'), moved.text);
 delete process.env.PUBLIC_ORIGIN;
 door.senders.length = 0;

 // Another Worker holds the live sender for this tool: a new one would stop its mail, so no sender is asked for, held key or not.
 // A held key then closes with "Mail is off", not the sign-in line that promises email.
 door.senders.push({ tool: 'fixture', address: 'https://other.example' });
 const blocked = await deploy();
 assert.equal(blocked.code, 0, blocked.text);
 assert.match(blocked.text, /Mail is off: this Worker's relay key is no longer live and fixture has a live sender for https:\/\/other\.example/);
 assert.doesNotMatch(blocked.text, /Sign in by email at/);
 setHeldSecrets(f.provider, f.provider.state.secrets.filter(({ name }) => name !== 'MAIL_API_KEY'));
 assert.equal((await deploy()).code, 0);
 assert.equal(issued(), 2);
 assert.equal(held().MAIL_API_KEY, undefined);

 // The person's own mail provider on the Worker is theirs: no sender is asked for.
 door.senders.length = 0;
 setHeldSecrets(f.provider, [...f.provider.state.secrets, { name: 'SENDGRID_API_KEY', value: 'own' }]);
 await deploy();
 assert.equal(issued(), 2);
 setHeldSecrets(f.provider, f.provider.state.secrets.filter(({ name }) => name !== 'SENDGRID_API_KEY'));

 // Mail off, then on later by hand, the way an agent that asked mail.sender itself does: one secret change of the
 // relay's four settings. A change that would leave MAIL_PROVIDER=none beside a new key is refused and changes nothing.
 const change = async (file, values, names) => {
  await writeFile(join(f.root, file), Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join(''), { mode: 0o600 });
  output.length = 0; const code = await f.run('--env-file', file, '--set-secret', names); return { code, text: output.join('') };
 };
 assert.equal((await change('off.env', { MAIL_PROVIDER: 'none' }, 'MAIL_PROVIDER')).code, 0);
 const relayNames = 'MAIL_PROVIDER,MAIL_FROM,MAIL_RELAY_URL,MAIL_API_KEY', manual = 'm'.repeat(43);
 const answer = { MAIL_PROVIDER: 'rer', MAIL_FROM: productionSender, MAIL_RELAY_URL: `${origin}/api/managed-mail/send`, MAIL_API_KEY: manual };
 const offHeld = held(), partial = await change('relay.env', answer, 'MAIL_API_KEY');
 assert.equal(partial.code, 4, partial.text);
 assert.ok(partial.text.includes(`--set-secret ${relayNames}`), partial.text);
 assert.deepEqual(held(), offHeld);
 assert.equal((await change('provider.env', { MAIL_PROVIDER: 'rer' }, 'MAIL_PROVIDER')).code, 3, 'a relay without its URL and key is refused');
 assert.deepEqual(held(), offHeld);
 // Follow the managed handoff with its actual receipt, including the optional relay bindings.
 output.length = 0;
 const envFile = join(f.root, 'relay.env'), nextKey = keyFor(issued() + 1);
 const setupCode = await main(['business', 'call', 'mail.sender', '--tool', 'fixture', '--address', address, '--env-file', envFile, '--json']);
 assert.equal(setupCode, 0);
 assert.ok(!output.join('').includes(nextKey));
 const receipt = JSON.parse(output.join(''));
 const manualOn = await deploy('--env-file', envFile, '--set-secret', receipt.set_secret);
 assert.equal(manualOn.code, 0);
 assert.equal(held().MAIL_PROVIDER, 'rer');
 assert.ok(held().MAIL_API_KEY === nextKey);
 assert.equal(held().TEXT_RELAY_URL, origin + '/api/managed-mail/text');
 assert.ok(!manualOn.text.includes(nextKey));
 // The seed's own provider is the same kind of change.
 assert.equal((await change('own.env', { MAIL_PROVIDER: 'resend', MAIL_FROM: productionSender, MAIL_API_KEY: 'r'.repeat(43) }, 'MAIL_PROVIDER,MAIL_FROM,MAIL_API_KEY')).code, 0);
 assert.equal(held().MAIL_PROVIDER, 'resend');
 // Leaving the relay removes its URL, so a later connected deploy keeps the owner's own provider and asks for no sender.
 assert.equal(held().MAIL_RELAY_URL, undefined);
 const senders = issued();
 assert.equal((await deploy()).code, 0);
 assert.equal(issued(), senders);
 assert.equal(held().MAIL_PROVIDER, 'resend');
 assert.equal(held().MAIL_API_KEY, 'r'.repeat(43));
 // The relay URL alone beside the owner's key would rebuild that shape: refused.
 assert.equal((await change('url.env', { MAIL_RELAY_URL: answer.MAIL_RELAY_URL }, 'MAIL_RELAY_URL')).code, 4);
 assert.equal(held().MAIL_RELAY_URL, undefined);
 // An explicit off survives removal of the sender and key, even on a connected computer.
 assert.equal((await change('off.env', { MAIL_PROVIDER: 'none' }, 'MAIL_PROVIDER')).code, 0);
 setHeldSecrets(f.provider, f.provider.state.secrets.filter(({ name }) => !['MAIL_FROM', 'MAIL_API_KEY'].includes(name)));
 const stillOff = await deploy();
 assert.equal(stillOff.code, 0, stillOff.text);
 assert.equal(issued(), senders);
 assert.equal(held().MAIL_PROVIDER, 'none');
 assert.equal(held().MAIL_RELAY_URL, undefined);
 const recordPath = join(f.root, '.rer/deploy/production.json');
 const savedDecision = await readFile(recordPath, 'utf8'), oldRecord = JSON.parse(savedDecision);
 delete oldRecord.mailOff;
 await writeFile(recordPath, JSON.stringify(oldRecord));
 try {
  await deploy(); // The old opaque provider cannot prove that automatic acquisition is wanted.
  assert.equal(issued(), senders);
  assert.equal(held().MAIL_PROVIDER, 'none');
 } finally { await writeFile(recordPath, savedDecision); }
 const selected = await change('relay.env', answer, relayNames);
 assert.equal(selected.code, 0, selected.text);
 assert.equal(held().MAIL_PROVIDER, 'rer');
 // The switch after the upload fails: the new key is only on the Worker, so the printed way on is revoke, then deploy.
 setHeldSecrets(f.provider, [{ name: 'MAIL_PROVIDER', value: 'none' }]);
 f.provider.fail('PUT', /\/secrets$/, { status: 400 });
 const unfinished = await deploy();
 assert.equal(unfinished.code, 4, unfinished.text);
 assert.match(unfinished.text, /mail\.sender\.revoke/);
 assert.equal(held().MAIL_PROVIDER, 'none');
 // Revoked (the Business lists no live sender for it): a plain deploy issues another and switches the relay on whole.
 const finished = await deploy();
 assert.equal(finished.code, 0, finished.text);
 assert.equal(held().MAIL_PROVIDER, 'rer');
 assert.equal(held().MAIL_RELAY_URL, `${origin}/api/managed-mail/send`);
 // The installation's own name (src/branding.json, written by rer setup) is the sender's, so the owner's inbox reads it,
 // not the seed's. The Worker's sender under the seed's name is replaced and named for revoking. A second seed of the same
 // company holding that name gets "<name> (<seed>)" rather than stopping the other's mail.
 await mkdir(join(f.root, 'src'), { recursive: true });
 await writeFile(join(f.root, 'src/branding.json'), JSON.stringify({ name: 'Ardnagree Garden Design', primaryColor: '#2F6B3A' }));
 execFileSync('git', ['add', 'src/branding.json'], { cwd: f.root });
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'installation name'], { cwd: f.root });
 door.senders.length = 0;
 door.senders.push({ tool: 'fixture', address });
 const named = await deploy();
 assert.equal(named.code, 0, named.text);
 assert.equal(door.calls.filter(call => call.name === 'mail.sender').at(-1).arguments.tool, 'Ardnagree Garden Design');
 assert.match(named.text, /earlier sender "fixture" is still listed[\s\S]*mail\.sender\.revoke --tool "fixture"/);
 // Both of its names held by other Workers: the rename is optional, so the Worker keeps the sender it holds.
 door.senders.length = 0;
 door.senders.push({ tool: 'fixture', address }, { tool: 'Ardnagree Garden Design', address: 'https://other.example' }, { tool: 'Ardnagree Garden Design (fixture)', address: 'https://third.example' });
 const heldKey = held().MAIL_API_KEY, asks = door.calls.filter(call => call.name === 'mail.sender').length;
 const kept = await deploy();
 assert.equal(kept.code, 0, kept.text);
 assert.equal(door.calls.filter(call => call.name === 'mail.sender').length, asks);
 assert.equal(held().MAIL_API_KEY, heldKey);
 assert.match(kept.text, /keeps its sender "fixture"; rer could not rename it to "Ardnagree Garden Design"/);
 assert.doesNotMatch(kept.text, /Mail is off/);
 door.senders.length = 0;
 door.senders.push({ tool: 'Ardnagree Garden Design', address: 'https://other.example' });
 const second = await deploy();
 assert.equal(second.code, 0, second.text);
 assert.equal(door.calls.filter(call => call.name === 'mail.sender').at(-1).arguments.tool, 'Ardnagree Garden Design (fixture)');
 // A deploy brand wins over the saved source for the relay, while the uploaded source is still HEAD.
 const brandPath = join(f.root, 'src/branding.json'), originalBrand = await readFile(brandPath, 'utf8');
 await writeFile(join(f.root, 'deploy.env'), '', { mode: 0o600 });
 await writeFile(join(f.root, 'deploy.env.brand.json'), JSON.stringify({ name: 'Harbour Gardens', primaryColor: '#336655' }));
 const git = (...args) => execFileSync('git', args, { cwd: f.root, encoding: 'utf8' }).trim();
 door.senders.length = 0;
 const fromInput = await deploy('--env-file', 'deploy.env');
 assert.equal(fromInput.code, 0, fromInput.text);
 assert.equal(door.calls.filter(call => call.name === 'mail.sender').at(-1).arguments.tool, 'Harbour Gardens');
 assert.equal(await readFile(brandPath, 'utf8'), originalBrand);
 assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
 assert.equal(f.provider.state.settings.bindings.find(binding => binding.name === 'RER_DEPLOY_SOURCE').text, git('rev-parse', 'HEAD'));
 door.senders.length = 0;
 execFileSync('git', ['rm', '-q', 'src/branding.json'], { cwd: f.root });
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'seed name again'], { cwd: f.root });
 // The same failure with the relay URL retired earlier: the key alone lands, so the way on removes it before deploying.
 output.length = 0;
 assert.equal(await f.run('--unset-secret', 'MAIL_RELAY_URL'), 0, output.join(''));
 setHeldSecrets(f.provider, [{ name: 'MAIL_PROVIDER', value: 'none' }]);
 f.provider.fail('POST', /\/versions/, { status: 400 });
 const keyOnly = await deploy();
 assert.equal(keyOnly.code, 4, keyOnly.text);
 assert.ok(keyOnly.text.includes('--unset-secret MAIL_API_KEY'), keyOnly.text);
 output.length = 0;
 assert.equal(await f.run('--unset-secret', 'MAIL_API_KEY'), 0, output.join(''));
 const keyOnlyFinished = await deploy();
 assert.equal(keyOnlyFinished.code, 0, keyOnlyFinished.text);
 assert.equal(held().MAIL_PROVIDER, 'rer');
 assert.equal(held().MAIL_RELAY_URL, `${origin}/api/managed-mail/send`);
 // An unconfirmed replacement must not become a mail-off upload or an automatic reissue.
 const beforeLoss = issued(), beforeWrites = f.provider.state.writes.length;
 door.senders.lost = keyFor(beforeLoss + 1);
 const lost = await deploy();
 assert.notEqual(lost.code, 0);
 assert.equal(issued(), beforeLoss + 1);
 assert.equal(f.provider.state.writes.length, beforeWrites);
 assert.ok(!lost.text.includes(door.senders.lost));
 assert.match(lost.text, /unknown|unconfirmed/i);
 assert.doesNotMatch(lost.text, /deploy again/i);
 delete door.senders.lost;
 // A seed with no MAIL_RELAY_URL secret cannot be pointed at the relay by a secret change: refused before any request.
 const declarationPath = join(f.root, 'deploy.json'), declaration = JSON.parse(await readFile(declarationPath, 'utf8'));
 declaration.secrets = declaration.secrets.filter(item => item.binding !== 'MAIL_RELAY_URL');
 await writeFile(declarationPath, JSON.stringify(declaration));
 const writes = f.provider.state.writes.length;
 assert.equal((await change('relay.env', answer, 'MAIL_PROVIDER,MAIL_FROM,MAIL_API_KEY')).code, 4);
 assert.equal(f.provider.state.writes.length, writes);
 // A seed that lists a Base mail input as an optional secret and keeps its shipped default in vars, without naming it in
 // publicSettings (Easel 0.2.2's MAIL_FROM, walk e), declared the switchable public setting: its dry run plans.
 const dryRun = async () => { output.length = 0; const code = await f.run('--dry-run'); return { code, text: output.join('') }; };
 Object.assign(declaration, { vars: { ...declaration.vars, MAIL_FROM: productionSender }, publicSettings: ['MAIL_PROVIDER'] });
 await writeFile(declarationPath, JSON.stringify(declaration));
 const listedSender = await dryRun();
 assert.equal(listedSender.code, 0, listedSender.text);
 const { plan } = listedSender.text.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line)).find(event => event.event === 'result');
 assert.ok(uploadedVersion);
 assert.deepEqual(plan.deployVersion, uploadedVersion);
 assert.ok(plan.vars.includes(uploadedVersion.name));
 // Any other var that shares a binding's name is refused before any request, naming the variable, the binding it collides
 // with and where both are declared, never the value.
 const note = 'synthetic-public-note';
 Object.assign(declaration, { vars: { ...declaration.vars, OWNER_NOTE: note }, secrets: [...declaration.secrets, { binding: 'OWNER_NOTE', environment: 'OWNER_NOTE', optional: true }] });
 await writeFile(declarationPath, JSON.stringify(declaration));
 const collided = await dryRun();
 assert.notEqual(collided.code, 0, collided.text);
 for (const name of ['invalid-public-variable', 'var:OWNER_NOTE', 'deploy.json vars.OWNER_NOTE', 'deploy.json secrets (binding OWNER_NOTE)', 'publicSettings']) assert.ok(collided.text.includes(name), collided.text);
 assert.ok(!collided.text.includes(note), collided.text);
 assert.equal(f.provider.state.writes.length, writes);

 // A routed pin from 0.2.138 on (Spool's 0.2.152) asks for a sender as its own rer did, or goes out with mail off. A pin
 // below it (Oncall's 0.2.131) never asked: the routed deploy asks on its first deploy only, and a Worker it already
 // deployed keeps the mail it holds.
 const g = await deployProviderFixture(t, { vars: { MAIL_PROVIDER: 'none' }, r2: [], publicSettings: ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL'], secrets: ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY'].map(name => ({ binding: name, environment: name, optional: true })) });
 globalThis.fetch.mock.mockImplementation((input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : input);
  return url.origin === origin ? door.fetch(url, init) : g.provider.fetch(input, init);
 });
 const legacy = dirname(fileURLToPath(import.meta.resolve('rer-legacy-fixture/package.json'))), pin = join(g.root, 'node_modules/@runeditrun/rer');
 await mkdir(dirname(pin), { recursive: true });
 await cp(legacy, pin, { recursive: true });
 await writeFile(join(g.root, 'adapter.mjs'), `
 import { ownerDeploy } from '@runeditrun/rer/deploy';
 const lifecycle = { run: async () => {}, settings: {}, hooks: {}, mailOffSignIn: 'rer signin' };
 export const commandAdapter = { ...lifecycle, deployDeclaration: 'deploy.json', deploy: ownerDeploy('factory-default.json', lifecycle) };
 `);
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'pinned built-in deploy'], { cwd: g.root });
 const routed = async version => {
  await writeFile(join(pin, 'package.json'), JSON.stringify({ ...JSON.parse(await readFile(join(legacy, 'package.json'), 'utf8')), version }));
  // Without a secret override this Worker's declared mail default is public.
  setHeldSecrets(g.provider, [], { MAIL_PROVIDER: 'none' });
  const before = issued();
  output.length = 0;
  const code = await g.run();
  return { code, text: output.join(''), asked: issued() - before, mail: g.provider.state.secrets.map(({ name }) => name).filter(name => name.startsWith('MAIL_')), provider: g.provider.state.secrets.find(({ name }) => name === 'MAIL_PROVIDER')?.value };
 };
 const stateDir = process.env.RER_BUSINESS_STATE_DIR;
 await saveState({ version: 1, credentialVersion: 2, origin, businessId: 'biz_1', executorId: 'exe_1', vendorHandles: [], awakeConsent: false });
 const old = await routed('0.2.131');
 assert.equal(old.code, 0, old.text);
 assert.deepEqual([old.asked, old.provider], [1, 'rer']);
 const redeployed = await routed('0.2.131');
 assert.equal(redeployed.code, 0, redeployed.text);
 assert.deepEqual([redeployed.asked, redeployed.mail], [0, []]);
 const connected = await routed('0.2.152');
 assert.equal(connected.code, 0, connected.text);
 assert.deepEqual([connected.asked, connected.provider], [1, 'rer']);
 process.env.RER_BUSINESS_STATE_DIR = join(home, 'disconnected');
 const alone = await routed('0.2.152');
 process.env.RER_BUSINESS_STATE_DIR = stateDir;
 assert.equal(alone.code, 0, alone.text);
 assert.deepEqual([alone.asked, alone.provider], [0, 'none']);
 assert.match(alone.text, /Mail is off/);
 assert.ok(g.provider.state.version?.id);

 // An install deployed with mail off from its settings file (MAIL_PROVIDER=none, as Uptime declares it: publicSettings,
 // vars and an optional secret) turns mail on in one secret change. Health reads back the owner's provider, a redeploy
 // with the same settings file keeps it and says so, and removing it brings back the public off, read back again.
 process.env.RER_BUSINESS_STATE_DIR = join(home, 'disconnected');
 const u = await deployProviderFixture(t, { vars: { MAIL_PROVIDER: 'none' }, r2: [], publicSettings: ['MAIL_PROVIDER'], secrets: ['MAIL_PROVIDER', 'MAIL_FROM', 'SENDGRID_API_KEY'].map(name => ({ binding: name, environment: name, optional: true })) });
 await writeFile(join(u.root, 'adapter.mjs'), `import { ownerDeploy } from ${JSON.stringify(new URL('./deploy.mjs', import.meta.url).href)};
 const lifecycle = { run: async () => {}, settings: {}, hooks: {}, mailOffSignIn: 'rer signin' };
 export const commandAdapter = { ...lifecycle, deploy: ownerDeploy('deploy.json', lifecycle) };`);
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'mail-less sign-in'], { cwd: u.root });
 await writeFile(join(u.root, 'deploy.env'), 'MAIL_PROVIDER=none\nMAIL_MODE=owner-only\n', { mode: 0o600 });
 const uDeploy = async (...flags) => { output.length = 0; const code = await u.run(...flags); return { code, text: output.join('') }; };
 const uProvider = () => { const row = u.provider.state.settings.bindings.find(({ name }) => name === 'MAIL_PROVIDER'); return row.type === 'plain_text' ? row.text : u.provider.state.secrets.find(({ name }) => name === 'MAIL_PROVIDER').value; };
 const uHealth = () => ownerKit(['health', '--declaration', 'deploy.json', '--environment', 'production'], { ...process.env }, { cwd: u.root });
 const mailOff = await uDeploy('--env-file', 'deploy.env');
 assert.equal(mailOff.code, 0, mailOff.text);
 // The same answers again are no change of its mail.
 const offAgain = await uDeploy('--env-file', 'deploy.env');
 assert.equal(offAgain.code, 0, offAgain.text);
 assert.equal(uProvider(), 'none');
 await writeFile(join(u.root, '.rer/mail.env'), `MAIL_PROVIDER=sendgrid\nMAIL_FROM=${productionSender}\nSENDGRID_API_KEY=${'s'.repeat(40)}\n`, { mode: 0o600 });
 const mailOn = await uDeploy('--env-file', '.rer/mail.env', '--set-secret', 'MAIL_PROVIDER,MAIL_FROM,SENDGRID_API_KEY');
 assert.equal(mailOn.code, 0, mailOn.text);
 assert.equal(uProvider(), 'sendgrid');
 await uHealth();
 const keptOn = await uDeploy('--env-file', 'deploy.env');
 assert.equal(keptOn.code, 0, keptOn.text);
 assert.equal(uProvider(), 'sendgrid');
 assert.match(keptOn.text, /keeps the MAIL_PROVIDER, MAIL_MODE it holds/);
 const backOff = await uDeploy('--unset-secret', 'MAIL_PROVIDER,MAIL_FROM,SENDGRID_API_KEY');
 assert.equal(backOff.code, 0, backOff.text);
 assert.equal(uProvider(), 'none');
 await uHealth();
 process.env.RER_BUSINESS_STATE_DIR = stateDir;

 // The rer mail adapter names the exact field or header the relay refuses without echoing values, and sends once omitted.
 const recorded = [];
 const relayFetch = async (_url, init) => {
  recorded.push(JSON.parse(init.body));
  return Response.json({ accepted: true, queued: true, messageId: '<recorded@mail.example.test>' }, { status: 202 });
 };
 const relayConfig = { provider: 'rer', mode: 'production', apiKey: key, relayUrl: `${origin}/api/managed-mail/send` };
 const relaySender = createMailSender(relayConfig, { fetch: relayFetch });
 const replyToAddress = 'staff-reply@clinic.test';
 const baseMessage = {
  deliveryId: 'relay-mail-check',
  from: productionSender,
  to: ['owner@clinic.test'],
  subject: 'Relay mail check',
  text: 'Check body',
 };
 await assert.rejects(
  () => relaySender.send({ ...baseMessage, replyTo: replyToAddress }),
  error => error instanceof MailValidationError
   && error.code === 'unsupported_provider_setting'
   && /replyTo/.test(error.message)
   && !error.message.includes(replyToAddress),
 );
 await assert.rejects(
  () => relaySender.send({ ...baseMessage, cc: ['cc@clinic.test'], replyTo: replyToAddress }),
  error => error instanceof MailValidationError
   && error.code === 'unsupported_provider_setting'
   && /\bcc\b/.test(error.message)
   && /\breplyTo\b/.test(error.message)
   && !error.message.includes(replyToAddress)
   && !error.message.includes('cc@clinic.test'),
 );
 await assert.rejects(
  () => relaySender.send({ ...baseMessage, headers: { 'Message-ID': '<caller@clinic.test>' } }),
  error => error instanceof MailValidationError
   && error.code === 'unsupported_provider_setting'
   && /header message-id/i.test(error.message)
   && !error.message.includes('caller@clinic.test'),
 );
 await assert.rejects(
  () => relaySender.send({ ...baseMessage, headers: { 'Auto-Submitted': 'no' } }),
  error => error instanceof MailValidationError
   && error.code === 'unsupported_provider_setting'
   && /Auto-Submitted/.test(error.message),
 );
 const warnings = [];
 const warnMock = t.mock.method(console, 'warn', (...args) => { warnings.push(args.join(' ')); });
 try {
  const ownerRelay = createOwnerRelaySender({ ownerEmail: 'owner@clinic.test', relayUrl: relayConfig.relayUrl, apiKey: key }, { fetch: relayFetch });
  const refusedOwner = await ownerRelay.send({ ...baseMessage, replyTo: replyToAddress });
  assert.deepEqual(refusedOwner, { provider: 'rer', status: 'rejected', providerMessageId: null, code: 'unsupported_provider_setting' });
  assert.ok(warnings.some(line => line.includes('replyTo') && !line.includes(replyToAddress)), warnings.join('\n'));
 } finally { warnMock.mock.restore(); }
 assert.equal(recorded.length, 0);
 const sent = await relaySender.send(baseMessage);
 assert.deepEqual(sent, { provider: 'rer', status: 'accepted', providerMessageId: '<recorded@mail.example.test>' });
 assert.equal(recorded.length, 1);
 assert.equal(recorded[0].to, 'owner@clinic.test');
 assert.equal(recorded[0].subject, 'Relay mail check');
});
