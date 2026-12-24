import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { signinCommand } from './signin.mjs';
import { smokeCommand } from './smoke.mjs';
import { resolveProject } from './project.mjs';
import { ownEntry } from '../global/checkout.mjs';
import { main } from './main.mjs';
import { ownerProvider } from '../modules/deploy-kit/tests/owner-provider.mjs';
import { main as ownerKit } from '../modules/deploy-kit/owner-cli.mjs';
import { pairedBindings } from '../modules/deploy-kit/pairing-inputs.mjs';
import { runtime, SECRET } from '../modules/operator-auth/tests/runtime.mjs';
import { applySql } from '../modules/operator-auth/tests/apply-sql.mjs';
import { ownerSigninDigest } from '../modules/operator-auth/owner-signin-grant.mjs';
import { createOwnerMailProofHandler } from '../modules/operator-auth/index.mjs';
import { MAIL_PROOF_PATH, MAIL_PROOF_PROTOCOL } from '../modules/operator-auth/mail-proof.mjs';

// rer signin against the fake Cloudflare account (the only fake, at the network
// edge) whose D1 query API reads and writes the hosted Worker's real D1 in workerd.

async function hosted(t, { claimed = true, mailProof = false, relay = false, allowList } = {}) {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'rer-signin-'))); t.after(() => rm(root, { recursive: true, force: true }));
 for (const path of ['dist/server', 'dist/client', 'migrations/core']) await mkdir(join(root, path), { recursive: true });
 await writeFile(join(root, 'dist/server/wrangler.json'), JSON.stringify({ main: 'index.js', no_bundle: true, rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }] }));
 await writeFile(join(root, 'dist/server/index.js'), 'export default {fetch(){}}');
 await writeFile(join(root, 'dist/client/index.html'), 'app');
 await writeFile(join(root, 'migrations/core/0001_app.sql'), 'CREATE TABLE app(id TEXT PRIMARY KEY);');
 await writeFile(join(root, 'deploy.json'), JSON.stringify({ version: 1, project: 'tests/fixture', compatibilityDate: '2026-09-08', d1: [{ binding: 'DB' }], secrets: [{ binding: 'SESSION_SECRET', environment: 'SESSION_SECRET' }] }));
 await writeFile(join(root, '.gitignore'), 'dist/\n.rer/\n');
 const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' });
 git('init', '-q'); git('add', '.'); git('commit', '-qm', 'first');
 const provider = ownerProvider();
 t.after(() => provider.close());
 const credentials = { CLOUDFLARE_ACCOUNT_ID: provider.accountId, CLOUDFLARE_API_TOKEN: provider.token };
 await ownerKit(['deploy', '--declaration', 'deploy.json', '--environment', 'production'], { ...credentials, SESSION_SECRET: SECRET }, { cwd: root, fetch: provider.fetch });
 // The session secret rer kept for this environment, as rer deploy keeps a generated one.
 await mkdir(join(root, '.rer/deploy'), { recursive: true });
 const keep = value => writeFile(join(root, '.rer/deploy/production.secrets.env'), `SESSION_SECRET=${value}\n`, { mode: 0o600 });
 await keep(SECRET);
 // The hosted Worker: Base operator-auth over its own D1, with the owner claimed.
 const { receipt } = JSON.parse(await readFile(join(root, '.rer/deploy/production.json'), 'utf8'));
 const app = await runtime(allowList ? { allowList } : mailProof ? { origin: receipt.origin, externalIssuers: ['https://idp.example.com'] } : {}, mailProof ? { mailProofDeployment: {
  MAIL_PROVIDER: relay ? 'rer' : 'cloudflare',
  ...(relay ? { MAIL_RELAY_URL: 'https://relay.example.test/api/managed-mail/send' } : {}),
  RER_DEPLOY_FINGERPRINT: receipt.fingerprint, RER_VERSION: { id: receipt.provider.versionId },
 } } : {});
 t.after(() => app.close());
 const db = await app.db;
 await db.prepare(await readFile(new URL('../modules/operator-auth/accounts/schema/owner-signin.sql', import.meta.url), 'utf8')).run();
 const ownerCookie = claimed ? await app.bootstrap() : null;
 if (claimed) await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('member-1','member@example.com','Member','member','active',1)").run();
 const uuid = provider.state.databases[0].uuid, calls = [], requests = [];
 let liveWorker = 'fixture-production';
 // D1 query API calls for the deployment's database run on the Worker's D1.
 const fetch = async (input, init = {}) => {
  const path = new URL(input).pathname;
  requests.push({ path, method: init.method ?? 'GET' });
  const worker = /\/workers\/scripts\/([^/]+)/.exec(path)?.[1];
  if (worker && worker !== liveWorker) return Response.json({ success: false, errors: [] }, { status: 404 });
  // The deployed Worker itself (rer reads its /auth/confirm page).
  if (new URL(input).hostname.endsWith('.workers.dev')) return app.call(new URL(input).pathname + new URL(input).search, { method: init.method ?? 'GET' });
  if (path.endsWith(`/d1/database/${uuid}/query`)) {
   calls.push(JSON.parse(init.body).sql);
   const result = await db.prepare(JSON.parse(init.body).sql).all();
   return Response.json({ success: true, errors: [], result: [{ success: true, results: result.results, meta: result.meta }] });
  }
  return provider.fetch(input, init);
 };
 const project = { root, profile: 'first-party', adapter: { deploy: Object.assign(async () => {}, { declaration: 'deploy.json' }) } };
 const signin = async (env = credentials, options = {}) => {
  const saved = Object.fromEntries(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'].map(name => [name, process.env[name]]));
  for (const name of Object.keys(saved)) delete process.env[name];
  Object.assign(process.env, env);
  const lines = [];
  try { return { ...await signinCommand(project, { environment: 'production', ...options }, { human: line => lines.push(line) }, { fetch }), lines }; }
  finally { for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } }
 };
 const token = lines => new URL(lines.join('\n').match(/https:\/\/\S+/)[0]).searchParams.get('token');
 const use = value => app.call('/auth/owner-signin', { method: 'POST', input: { token: value } });
 return { root, app, db, calls, requests, provider, signin, token, use, keep, ownerCookie, fetch, credentials, setLiveWorker: worker => { liveWorker = worker; } };
}

async function installMailAuthority(db) {
 for (const path of ['owner-mailboxes.sql', 'local-mail-authority.sql']) {
  await applySql(db, await readFile(new URL(`../modules/operator-auth/accounts/schema/${path}`, import.meta.url), 'utf8'));
 }
}

async function proveProductionRelaySmoke(t) {
 const h = await hosted(t, { mailProof: true, relay: true });
 const { receipt } = JSON.parse(await readFile(join(h.root, '.rer/deploy/production.json'), 'utf8'));
 const { origin, worker } = receipt;
 const project = { root: h.root, profile: 'first-party', adapter: { deploy: Object.assign(async () => {}, { declaration: 'deploy.json' }), signInPath: '/signin' } };
 const report = [];
 const fetch = async (input, init = {}) => {
  const url = new URL(input);
  assert.equal(url.origin, origin);
  const { pathname: path } = url;
  if (path === MAIL_PROOF_PATH) {
   const proofProtocol = new Headers(init.headers).get('rer-mail-proof');
   return h.app.call(path, { method: init.method, headers: { 'rer-mail-proof': proofProtocol }, ...(init.body ? { input: JSON.parse(init.body) } : {}) });
  }
  if (path === '/health') return Response.json({ ok: true, deployment: { sourceSha: receipt.source.sha, fingerprint: receipt.fingerprint } });
  return new Response('<html><body>Fixture Co</body></html>', { headers: { 'content-type': 'text/html' } });
 };
 t.mock.method(globalThis, 'fetch', fetch);
 const run = () => smokeCommand(project, { environment: 'production', companyName: 'Fixture Co' }, { human: line => report.push(line) });
 const mail = outcome => outcome.result.checks.find(item => item.name === 'owner mail');
 const unverified = async () => { const check = mail(await run()); assert.deepEqual([check.ok, check.ran], [true, false]); assert.match(check.detail, /not a fault, nothing to fix/); };
 // The older CLI's capability probe is answered before it could request a send.
 // An edition can mount only the packaged proof in front of its older auth routes.
 const standalone = createOwnerMailProofHandler(deployment => ({ db: h.db, config: h.app.config, mailProofDeployment: deployment }));
 const head = path => new Request(new URL(path, origin), { method: 'HEAD' });
 const deploymentIdentity = { RER_DEPLOY_FINGERPRINT: receipt.fingerprint, RER_VERSION: { id: receipt.provider.versionId } };
 assert.equal(await standalone(head('/signin'), undefined), null);
 for (const [provider, expected] of [['none', 'none'], ['', 'unverifiable'], ['rer', 'unverifiable']]) {
  const capability = await standalone(head(MAIL_PROOF_PATH), { ...deploymentIdentity, MAIL_PROVIDER: provider });
  assert.equal(capability.headers.get('rer-mail-proof-availability'), expected);
 }
 const legacy = await h.app.call(MAIL_PROOF_PATH, { method: 'HEAD' });
 assert.equal(legacy.headers.get('rer-mail-proof-availability'), 'unverifiable');
 await unverified();
 assert.deepEqual(await h.app.mails(), []);

 // A bootstrap claim, and even a CLI owner link, can establish a session
 // without witnessing that the configured mailbox belongs to the owner.
 await installMailAuthority(h.db);
 await unverified();
 const ownerLink = await h.signin();
 assert.equal((await h.use(h.token(ownerLink.lines))).status, 303);
 await unverified();
 assert.deepEqual(await h.app.mails(), []);

 const call = (path, input, cookie) => h.app.call(path, { method: 'POST', input, cookie });
 assert.equal((await call('/auth/settings/identity', { idpSignIn: true }, h.ownerCookie)).status, 200);
 const identity = { issuer: 'https://idp.example.com', subject: 'owner-account', email: 'owner@example.com', emailVerified: true };
 assert.equal((await call('/test/external', { identity: { ...identity, emailVerified: false } })).status, 403);
 await unverified();
 assert.equal((await call('/test/external', { identity })).status, 200);
 const accepted = await run();
 assert.deepEqual([accepted.ok, mail(accepted).status, mail(accepted).mode, mail(accepted).worker], [true, 'accepted', 'rer', worker], mail(accepted).detail);
 const refused = await run();
 assert.deepEqual([refused.ok, mail(refused).status, mail(refused).mode, mail(refused).worker], [false, 'rejected', 'rer', worker]);
 assert.deepEqual((await h.app.mails()).map(message => message.to), ['owner@example.com', 'owner@example.com']);
 await h.db.prepare("UPDATE oa_operators SET email='new@example.com' WHERE role='owner'").run();
 await h.db.prepare("UPDATE oa_operators SET email='owner@example.com' WHERE role='owner'").run();
 await unverified();
 assert.equal((await call('/auth/magic-link', { email: 'owner@example.com' })).status, 202);
 assert.equal((await call('/auth/confirm', { token: (await h.app.link()).searchParams.get('token') })).status, 303);
 assert.equal(mail(await run()).status, 'rejected', 'a verified email link reaches the relay again');
 assert.ok(report.some(line => line.startsWith('PASS owner mail') && line.includes('accepted')));
 assert.ok(report.some(line => line.startsWith('FAIL owner mail') && line.includes('refused')));
}

async function files(directory) {
 const out = [];
 for (const entry of await readdir(directory, { withFileTypes: true, recursive: true })) if (entry.isFile() && !entry.parentPath.includes('/.git')) out.push(await readFile(join(entry.parentPath, entry.name), 'utf8'));
 return out;
}

test('rer signin gives the recorded owner a one-time link without mail; its use is logged and lets the owner correct the email', async t => {
 const h = await hosted(t);
 const result = await h.signin();
 assert.equal(result.owner, 'owner@example.com');
 assert.ok(result.expiresAt - Date.now() <= 15 * 60000 && result.expiresAt - Date.now() > 14 * 60000);
 assert.equal(result.link, undefined, 'the link is printed, not returned as data');
 const text = result.lines.join('\n'), token = h.token(result.lines);
 assert.equal(text.split(token).length, 2, 'the link is printed exactly once');
 assert.match(text, /https:\/\/fixture-production\.[a-z0-9-]+\.workers\.dev\/auth\/owner-signin\?token=/);
 // Only the digest reached the database, and the token is in no file the checkout keeps.
 assert.equal(h.calls.some(sql => sql.includes(token)), false);
 assert.equal((await h.db.prepare('SELECT token_hash FROM oa_owner_signins').first()).token_hash, await ownerSigninDigest(token));
 assert.equal((await files(h.root)).some(content => content.includes(token)), false);
 // A GET only shows the confirmation; it does not sign in (link scanners).
 const page = await h.app.call(`/auth/owner-signin?token=${token}`);
 assert.equal(page.status, 200);
 assert.match(await page.text(), /Sign in as the owner of/);
 const used = await h.use(token);
 assert.equal(used.status, 303);
 const cookie = used.headers.get('set-cookie');
 assert.match(cookie, /^__Host-operator_session=[^;]+;.*; Secure$/);
 const session = await (await h.app.call('/auth/session', { cookie: cookie.split(';')[0] })).json();
 assert.equal(session.operator.email, 'owner@example.com');
 assert.equal(session.operator.role, 'owner');
 const audit = await h.db.prepare("SELECT actor_id FROM oa_auth_audit WHERE action='owner:signin-link'").all();
 assert.deepEqual(audit.results.map(row => row.actor_id), [session.operator.id]);
 // A second use fails, and its page says so.
 assert.equal((await h.use(token)).status, 400);
 assert.equal((await h.app.call(`/auth/owner-signin?token=${token}`)).status, 400);
 // The owner's wrong email: this fresh session may change it; an older session may not.
 const stale = await h.app.call('/auth/email', { method: 'POST', input: { email: 'owner-real@example.com' }, cookie: h.ownerCookie });
 assert.equal(stale.status, 403);
 assert.deepEqual(await stale.json(), { error: 'step_up_required' });
 // It counts once the link sent to the new address is confirmed in this session; an address in use answers the same until then.
 const correct = email => h.app.call('/auth/email', { method: 'POST', input: { email }, cookie: cookie.split(';')[0] });
 const confirm = async cookie => h.app.call('/auth/confirm', { method: 'POST', input: { token: (await h.app.link()).searchParams.get('token') }, cookie });
 const changed = await correct('owner-real@example.com');
 assert.deepEqual([changed.status, await changed.json()], [202, { status: 'confirm_sent' }]);
 assert.deepEqual((await h.app.mails()).at(-1).to, ['owner-real@example.com']);
 assert.equal((await h.signin()).owner, 'owner@example.com', 'nothing changes before the link is opened');
 assert.equal((await confirm()).status, 400, 'nor when it is opened somewhere else');
 assert.equal((await confirm(cookie.split(';')[0])).status, 303);
 const taken = await correct('member@example.com');
 assert.deepEqual([taken.status, await taken.json()], [202, { status: 'confirm_sent' }]);
 assert.equal((await confirm(cookie.split(';')[0])).status, 409, 'an address another operator holds is refused to whoever reads its mail');
 // The next link names the corrected owner.
 assert.equal((await h.signin()).owner, 'owner-real@example.com');

 // The owner's own way back without mail or rer: an owner key, made once in the app and shown once.
 const owned = cookie.split(';')[0];
 assert.equal((await h.app.call('/auth/owner-key')).status, 303, 'signed out, the key page sends you to sign in');
 assert.equal((await h.app.call('/auth/owner-key', { method: 'POST', input: {} })).status, 403);
 const makeKey = cookie => h.app.call('/auth/owner-key', { method: 'POST', input: {}, cookie });
 const enter = async value => (await h.app.call('/auth/owner-key/signin', { method: 'POST', input: { key: value } })).headers.get('set-cookie').split(';')[0];
 // An open session without a fresh proof makes a first key, once. That key signs in, proves nothing more, and is told to the owner.
 const pressed = await Promise.all([makeKey(h.ownerCookie), makeKey(h.ownerCookie)]);
 assert.deepEqual(pressed.map(answer => answer.status).sort(), [201, 403], 'two presses at once make one key');
 const first = await (await pressed.find(answer => answer.status === 201)).json();
 const plain = await enter(first.key);
 assert.deepEqual(await (await makeKey(plain)).json(), { error: 'step_up_required' }, 'a live key is not replaced without a fresh proof');
 assert.equal((await h.app.call('/auth/email', { method: 'POST', input: { email: 'else@example.com' }, cookie: plain })).status, 403);
 const notices = async () => (await h.app.mails()).filter(message => /owner key/i.test(message.subject)).map(message => [message.to[0], message.subject]);
 assert.deepEqual(await notices(), [['owner-real@example.com', 'Owner key made for your workspace']]);
 const proven = async cookie => (await h.app.call('/test/proven', { cookie })).json();
 assert.deepEqual([await proven(owned), await proven(h.ownerCookie), await proven(plain)], [true, false, false], 'an open session does not take the backup alone');
 const made = await makeKey(owned);
 assert.equal(made.status, 201);
 assert.equal((await h.app.call('/auth/owner-key/signin', { method: 'POST', input: { key: first.key } })).status, 400, 'a new key ends the old one');
 assert.deepEqual((await h.db.prepare("SELECT action FROM oa_auth_audit WHERE action LIKE 'owner:key-%' ORDER BY rowid").all()).results.map(row => row.action), ['owner:key-made', 'owner:key-replaced']);
 assert.equal((await notices()).length, 2);
 const { key } = await made.json();
 assert.match(key, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
 const stored = await h.db.prepare('SELECT * FROM oa_owner_signins').all();
 assert.equal(JSON.stringify(stored.results).includes(key.replaceAll('-', '')), false, 'only a digest is stored');
 const withKey = value => h.app.call('/auth/owner-key/signin', { method: 'POST', input: { key: value } });
 const keyed = await withKey(` ${key.toLowerCase().replaceAll('-', ' ')} `);
 assert.equal(keyed.status, 303, 'case, spaces and dashes do not matter');
 const keyedSession = await (await h.app.call('/auth/session', { cookie: keyed.headers.get('set-cookie').split(';')[0] })).json();
 assert.equal(keyedSession.operator.email, 'owner-real@example.com');
 assert.equal((await withKey(key)).status, 303, 'the key works again: it is not used up');
 assert.equal((await withKey('0000-0000-0000-0000-0000-0000-0000-0000')).status, 400);
 const remade = await makeKey(keyed.headers.get('set-cookie').split(';')[0]);
 assert.equal((await withKey(key)).status, 400, 'a key made with a fresh proof is one, and can be replaced after signing in with it');
 assert.equal((await withKey((await remade.json()).key)).status, 303);

 // --mail asks the deployed tool itself, at its recorded address and through its own door, for OWNER_EMAIL's sign-in
 // mail, with no Cloudflare credentials. The tool here is Base operator-auth (a mail limit of one) at that address.
 const origin = JSON.parse(await readFile(join(h.root, '.rer/deploy/production.json'), 'utf8')).receipt.origin;
 const tool = await runtime({ origin, emailLimit: 1 });
 t.after(() => tool.close());
 await tool.bootstrap();
 const asked = [];
 const toTool = async (input, init) => {
  const url = new URL(input);
  asked.push({ url: url.href, headers: init.headers });
  return tool.call(url.pathname, { method: init.method, input: JSON.parse(init.body), origin: init.headers.origin, headers: { 'Sec-Fetch-Site': init.headers['sec-fetch-site'] } });
 };
 const mail = async () => {
  const saved = Object.fromEntries(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'OWNER_EMAIL'].map(name => [name, process.env[name]]));
  for (const name of Object.keys(saved)) delete process.env[name];
  process.env.OWNER_EMAIL = 'Owner@Example.com';
  const lines = [];
  try { return { result: await signinCommand({ root: h.root, profile: 'first-party', adapter: { deploy: Object.assign(async () => {}, { declaration: 'deploy.json' }) } }, { environment: 'production', mail: true }, { human: line => lines.push(line) }, { fetch: toTool }), lines }; }
  catch (error) { return { error, lines }; }
  finally { for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } }
 };
 const sent = await mail();
 assert.equal(sent.error, undefined);
 assert.deepEqual([sent.result.status, sent.result.owner, asked[0].url], [202, 'owner@example.com', `${origin}/auth/owner-magic-link`]);
 assert.match(sent.lines.join('\n'), /answered 202: accepted/);
 const deadline = Date.now() + 5000;
 let messages = await tool.mails();
 while (!messages.length && Date.now() < deadline) {
  await new Promise(resolve => setTimeout(resolve, 10));
  messages = await tool.mails();
 }
 assert.equal(messages.length, 1, 'background owner delivery reached the recorder');
 const [message] = messages;
 assert.deepEqual(message.to, ['owner@example.com']);
 assert.equal((await tool.call((await tool.link()).pathname + (await tool.link()).search)).status, 200, 'the mailed link opens on the tool');
 // A refusal (the tool's own mail limit) exits 1 with the tool's status and words, and no second mail.
 const refused = await mail();
 assert.equal(refused.error?.exitCode, 1);
 assert.match(refused.error.message, /answered 429/);
 assert.equal((await tool.mails()).length, 1);
});

test('an owner link is refused when expired, minted for a non-owner, or without the deploy credentials; --as gives only a member a link', async t => {
 const h = await hosted(t);
 const realNow = Date.now;
 const at = async offset => { t.mock.method(Date, 'now', () => realNow() + offset); try { return await h.signin(); } finally { Date.now.mock.restore(); } };
 // Minted 16 minutes ago: expired.
 const expired = h.token((await at(-16 * 60000)).lines);
 assert.equal((await h.use(expired)).status, 400);
 // Minted by a clock a day ahead: the Worker never honours more than 15 minutes from its own now.
 const ahead = h.token((await at(86400000)).lines);
 assert.equal((await h.use(ahead)).status, 400);
 // A grant naming a member, as anyone writing the table directly could make: refused.
 const member = 'm'.repeat(43);
 await h.db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at) VALUES('g-member',?,'member-1',1,?,?)`).bind(await ownerSigninDigest(member), realNow(), realNow() + 600000).run();
 assert.equal((await h.app.call(`/auth/owner-signin?token=${member}`)).status, 400);
 assert.equal((await h.use(member)).status, 400);
 assert.equal((await h.db.prepare("SELECT count(*) AS n FROM oa_auth_audit WHERE action='owner:signin-link'").first()).n, 0, 'no refused link signed anyone in');
 // Without the Cloudflare credentials nothing is asked of the provider and nothing is written.
 const before = h.calls.length;
 await assert.rejects(h.signin({}), error => error.exitCode === 3 && /CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN/.test(error.message));
 await assert.rejects(h.signin({ CLOUDFLARE_ACCOUNT_ID: 'b'.repeat(32), CLOUDFLARE_API_TOKEN: 'another-account' }), error => error.exitCode !== 0);
 assert.equal(h.calls.length, before);
 assert.equal((await h.db.prepare('SELECT count(*) AS n FROM oa_owner_signins').first()).n, 3);
 // --as operator: a member account rer adds for agents, signed in once through the Worker's own email-link door.
 const operator = await h.signin(h.credentials, { as: 'operator' });
 assert.deepEqual([operator.member, operator.role, operator.link], ['operator@rer.invalid', 'member', undefined]);
 const text = operator.lines.join('\n'), link = h.token(operator.lines);
 assert.equal(text.split(link).length, 2, 'the link is printed exactly once');
 assert.match(text, /\nRER_OPEN https:\/\/fixture-production\.[a-z0-9-]+\.workers\.dev\/auth\/confirm\?token=\S+$/);
 assert.equal(h.calls.some(sql => sql.includes(link)), false, 'only the digest reaches the database');
 const confirm = value => h.app.call('/auth/confirm', { method: 'POST', input: { token: value } });
 const entered = await confirm(link);
 assert.deepEqual([entered.status, entered.headers.get('location')], [303, '/app']);
 const session = await (await h.app.call('/auth/session', { cookie: entered.headers.get('set-cookie').split(';')[0] })).json();
 assert.deepEqual([session.operator.email, session.operator.role], ['operator@rer.invalid', 'member']);
 assert.equal((await h.db.prepare("SELECT count(*) AS n FROM oa_auth_audit WHERE action='operator:rer-added'").first()).n, 1, 'the owner\'s audit says rer added it');
 assert.equal((await confirm(link)).status, 400, 'single use');
 // The next one reuses that account; --as EMAIL takes an active member; never an owner or an unknown address.
 assert.equal((await h.signin(h.credentials, { as: 'operator' })).member, 'operator@rer.invalid');
 assert.equal((await h.db.prepare("SELECT count(*) AS n FROM oa_operators WHERE email='operator@rer.invalid'").first()).n, 1);
 // An owner who makes it an Admin keeps the door open for it.
 await h.db.prepare("UPDATE oa_operators SET role='admin',version=version+1 WHERE email='operator@rer.invalid'").run();
 assert.equal((await h.signin(h.credentials, { as: 'operator' })).role, 'admin');
 assert.equal((await h.signin(h.credentials, { as: 'Member@Example.com' })).member, 'member@example.com');
 const live = async () => (await h.db.prepare('SELECT count(*) AS n FROM oa_tokens WHERE revoked_at IS NULL AND consumed_at IS NULL').first()).n;
 const issued = await live();
 await assert.rejects(h.signin(h.credentials, { as: 'owner@example.com' }), error => error.exitCode !== 0 && /signs in members only/.test(error.message));
 await assert.rejects(h.signin(h.credentials, { as: 'nobody@example.com' }), error => error.exitCode !== 0 && /No one with the email/.test(error.message));
 await assert.rejects(h.signin(h.credentials, { as: 'operator', mail: true }), error => /--as and --mail do not combine/.test(error.message));
 // A kept secret the live Worker no longer uses: its own page refuses the link, and rer withdraws it.
 await h.keep('a-different-session-secret-than-the-worker-holds');
 await assert.rejects(h.signin(h.credentials, { as: 'operator' }), error => error.exitCode !== 0 && /confirmation page refused[^]*because \S+ no longer holds the session secret/.test(error.message));
 assert.equal(await live(), issued);
 // The right secret, but the app leaves the address out: that is the reason given, and nothing stays behind.
 const listed = await hosted(t, { allowList: ['owner@example.com', 'member@example.com'] });
 await assert.rejects(listed.signin(listed.credentials, { as: 'operator' }), error => /leave operator@rer\.invalid out/.test(error.message) && !/no longer holds/.test(error.message));
 assert.deepEqual({ ...await listed.db.prepare('SELECT (SELECT count(*) FROM oa_operators) AS people,(SELECT count(*) FROM oa_step_up_challenges) AS proofs').first() }, { people: 2, proofs: 0 });
 // Before the owner's claim --as writes nothing, so the claim still succeeds.
 const unclaimed = await hosted(t, { claimed: false });
 await assert.rejects(unclaimed.signin(unclaimed.credentials, { as: 'operator' }), error => /No owner has claimed/.test(error.message));
 assert.equal((await unclaimed.db.prepare('SELECT count(*) AS n FROM oa_operators').first()).n, 0);
 assert.match(await unclaimed.app.bootstrap(), /operator_session=/);
});

test('rer signin directs native-auth owners to their own sign-in without a link, and selects only the held app identity, refusing mismatched or replaced targets', async t => {
 {
 const saved = { ...process.env };
 t.after(() => { for (const key of Object.keys(process.env)) if (!Object.hasOwn(saved, key)) delete process.env[key]; Object.assign(process.env, saved); });
 for (const signInPath of ['/login', undefined]) {
  const h = await hosted(t);
  await h.db.prepare('DROP TABLE oa_owner_signins').run();
  await writeFile(join(h.root, '.node-version'), process.versions.node);
  await writeFile(join(h.root, 'adapter.mjs'), `export const commandAdapter = {deploy: Object.assign(async()=>{}, {declaration:'deploy.json'}), ...${JSON.stringify({ signInPath })}};`);
  await writeFile(join(h.root, 'OPERATIONS.json'), JSON.stringify({ version: 2, project: 'tests/fixture', runtime: { requirements: [] }, requiredEnvironment: [], seedContract: { version: 1, profile: 'first-party', adapter: 'adapter.mjs' }, commands: { deploy: { argv: ['node', 'adapter.mjs'], inputs: ['adapter.mjs', 'deploy.json'], effects: 'Manage the test deployment.' } } }));
  Object.assign(process.env, h.credentials);
  const network = t.mock.method(globalThis, 'fetch', h.fetch), lines = [];
  const stdout = t.mock.method(process.stdout, 'write', text => { lines.push(String(text)); return true; });
  let exit;
  try { exit = await main(['signin', '--cwd', h.root, '--json']); }
  finally { stdout.mock.restore(); network.mock.restore(); }
  assert.equal(exit, 4, lines.join(''));
  const events = lines.join('').trim().split('\n').map(line => JSON.parse(line));
  const failure = events.find(event => event.event === 'error');
  assert.match(failure.message, /seed's own sign-in/i);
  const destination = new URL(failure.message.match(/https:\/\/\S+/)[0]);
  const record = JSON.parse(await readFile(join(h.root, '.rer/deploy/production.json'), 'utf8'));
  assert.equal(destination.origin, record.receipt.origin);
  assert.equal(destination.pathname, signInPath ?? '/setup');
  assert.ok(h.calls.length > 0 && h.calls.every(sql => /^SELECT\b/.test(sql)), 'native sign-in refuses without writing an owner grant');
  assert.equal(events.at(-1).ok, false);
  t.diagnostic(failure.message);
 }
 }
 const h = await hosted(t);
 await writeFile(join(h.root, '.node-version'), process.versions.node);
 await writeFile(join(h.root, 'adapter.mjs'), "export const commandAdapter = {deploy: Object.assign(async()=>{}, {declaration:'deploy.json'})};");
 await writeFile(join(h.root, 'OPERATIONS.json'), JSON.stringify({ version: 2, project: 'tests/fixture', runtime: { requirements: [] }, requiredEnvironment: [], seedContract: { version: 1, profile: 'first-party', adapter: 'adapter.mjs' }, commands: { deploy: { argv: ['node', 'adapter.mjs'], inputs: ['adapter.mjs', 'deploy.json'], effects: 'Manage the test deployment.' } } }));
 const run = async (args = [], credentials = h.credentials) => {
  const saved = { ...process.env }, lines = [];
  delete process.env.CLOUDFLARE_ACCOUNT_ID; delete process.env.CLOUDFLARE_API_TOKEN;
  Object.assign(process.env, credentials);
  const network = t.mock.method(globalThis, 'fetch', h.fetch);
  const stdout = t.mock.method(process.stdout, 'write', text => { lines.push(String(text)); return true; });
  let exit;
  try { exit = await main(['signin', '--cwd', h.root, ...args]); }
  finally {
   stdout.mock.restore(); network.mock.restore();
   for (const key of Object.keys(process.env)) if (!Object.hasOwn(saved, key)) delete process.env[key];
   Object.assign(process.env, saved);
  }
  return { exit, text: lines.join('') };
 };
 const runJson = async (args = [], credentials) => {
  const { exit, text } = await run(['--json', ...args], credentials);
  const events = text.trim().split('\n').map(line => JSON.parse(line));
  return { exit, result: events.at(-1), error: events.find(event => event.event === 'error') };
 };
 const verifyLink = async (value, origin) => {
  const link = new URL(value);
  assert.equal(link.origin, origin);
  assert.equal(link.pathname, '/auth/owner-signin');
  assert.equal((await h.use(link.searchParams.get('token'))).status, 303);
 };
 const succeeds = async origin => {
  const { exit, result, error } = await runJson();
  assert.equal(exit, 0, error?.message);
  await verifyLink(result.link, origin);
 };
 await succeeds('https://fixture-production.fixture-account.workers.dev');
 const file = join(h.root, 'signin.env');
 await writeFile(file, `# standalone owner\nCLOUDFLARE_API_TOKEN=${h.credentials.CLOUDFLARE_API_TOKEN}\nCLOUDFLARE_ACCOUNT_ID=${h.credentials.CLOUDFLARE_ACCOUNT_ID}\n`, { mode: 0o600 });
 const requestsBefore = h.requests.length;
 const args = ['--env-file', 'signin.env'];
 for (const credentials of [h.credentials, { CLOUDFLARE_ACCOUNT_ID: h.credentials.CLOUDFLARE_ACCOUNT_ID }]) {
  const blocked = await runJson(args, credentials);
  assert.equal(blocked.exit, 4);
  assert.equal(blocked.result.link, undefined);
  assert.match(blocked.error.message, /signin\.env:2.*CLOUDFLARE_API_TOKEN/);
  assert.ok(!blocked.error.message.includes(h.credentials.CLOUDFLARE_API_TOKEN));
 }
 assert.equal(h.requests.length, requestsBefore);
 const standalone = await runJson(args, {});
 assert.equal(standalone.exit, 0, standalone.error?.message);
 await verifyLink(standalone.result.link, 'https://fixture-production.fixture-account.workers.dev');
 await rm(file);
 const statePath = join(h.root, '.rer/deploy/production.json');
 const saved = JSON.parse(await readFile(statePath, 'utf8'));
 saved.worker = 'synthetic-customer-app';
 saved.receipt.origin = 'https://app.customer.example';
 const [oldName, database] = Object.entries(saved.owned.d1)[0];
 saved.owned.d1 = { 'synthetic-customer-app-db': database };
 h.provider.state.databases.find(row => row.name === oldName).name = 'synthetic-customer-app-db';
 h.setLiveWorker(saved.worker);
 const save = record => writeFile(statePath, JSON.stringify(record));
 await save(saved);
 // Native apps keep a separate, valid public-page Worker record with the same project/environment.
 const page = { ...saved, worker: 'synthetic-customer-app-page', owned: { ...saved.owned, d1: {} }, receipt: { ...saved.receipt, origin: 'https://page.customer.example' } };
 await writeFile(join(h.root, '.rer/deploy/production.page.json'), JSON.stringify(page));
 h.requests.length = 0;
 await succeeds(saved.receipt.origin);
 const human = await run();
 assert.equal(human.exit, 0);
 const markers = [...human.text.matchAll(/^RER_OPEN (\S+)$/gm)];
 assert.equal(markers.length, 1, 'one marker gives the owner link to the terminal');
 const [, link] = markers[0];
 assert.equal(human.text.split(link).length, 2, 'the link appears only in the marker');
 await verifyLink(link, saved.receipt.origin);
 assert.ok(h.requests.some(({ path }) => path.includes(`/workers/scripts/${saved.worker}/`)));
 assert.ok(h.requests.every(({ path }) => !path.includes(page.worker)), 'the page record never supplies the signin target');
 assert.ok(h.requests.every(({ path }) => !path.endsWith('/workers/subdomain')), 'a recorded app origin does not require workers.dev');
 assert.ok(h.calls.some(sql => /^INSERT INTO oa_owner_signins/.test(sql)));
 let grants = (await h.db.prepare('SELECT count(*) AS n FROM oa_owner_signins').first()).n;
 const refuses = async (args, credentials, pattern) => {
  h.calls.length = 0;
  const result = await runJson(args, credentials);
  assert.notEqual(result.exit, 0);
  assert.equal(result.result.link, undefined);
  assert.match(result.error.message, pattern);
  assert.ok(h.calls.every(sql => /^SELECT\b/.test(sql)), 'refusal cannot write an owner grant');
  assert.equal((await h.db.prepare('SELECT count(*) AS n FROM oa_owner_signins').first()).n, grants);
 };
 await refuses([], { ...h.credentials, CLOUDFLARE_ACCOUNT_ID: 'b'.repeat(32) }, /owner-state-target-mismatch/);
 const declarationPath = join(h.root, 'deploy.json'), declaration = await readFile(declarationPath, 'utf8');
 await writeFile(declarationPath, JSON.stringify({ ...JSON.parse(declaration), project: 'tests/another-app' }));
 await refuses([], undefined, /owner-state-target-mismatch/);
 await writeFile(declarationPath, declaration);
 await writeFile(join(h.root, '.rer/deploy/staging.json'), JSON.stringify(saved));
 await refuses(['--environment', 'staging'], undefined, /owner-state-target-mismatch/);
 await rm(statePath);
 await refuses([], undefined, /No deployment of the production environment/);
 await save({ ...saved, receipt: null });
 await refuses([], undefined, /no completed rer deployment/);
 await save(saved);
 // A hook may select the native app record as well; it still cannot turn a page into an auth app.
 const hookPath = join(h.root, '.rer/deploy/production.hook.json');
 await writeFile(hookPath, JSON.stringify({ state: '.rer/deploy/production.page.json' }));
 h.setLiveWorker(page.worker);
 await refuses([], undefined, /seed's own sign-in flow/);
 await writeFile(hookPath, JSON.stringify({ state: '.rer/deploy/production.json' }));
 h.setLiveWorker(saved.worker);
 await succeeds(saved.receipt.origin);
 // The owner deleted the Business trust in Cloudflare, one setting at a time: sign-in refuses while part of it is left, then works.
 const { state } = h.provider, trusted = structuredClone(saved), five = Object.fromEntries(pairedBindings.map(name => [name, `trust-${name}`]));
 for (const holder of [state.settings, state.version.resources]) holder.bindings = [...holder.bindings.filter(row => !five[row.name]), ...Object.entries(five).map(([name, text]) => ({ type: 'plain_text', name, text }))];
 state.versions = [state.version];
 trusted.receipt.worker = saved.worker;
 Object.assign(trusted.receipt.config.vars, five);
 await save(trusted);
 await succeeds(saved.receipt.origin);
 grants = (await h.db.prepare('SELECT count(*) AS n FROM oa_owner_signins').first()).n;
 for (const name of pairedBindings.slice(1)) await h.provider.deleteVariables(name);
 await refuses([], undefined, /RER_OWNER_CLAIM_ISSUER is still set[^]*then run [^\n]*rer\S* deploy --environment production/);
 await h.provider.deleteVariables(pairedBindings[0]);
 await succeeds(saved.receipt.origin);
 const unpaired = JSON.parse(await readFile(statePath, 'utf8'));
 assert.equal(unpaired.unpaired, true);
 assert.deepEqual([unpaired.receipt.provider.versionId, unpaired.receipt.config.vars, unpaired.receipt.configSha256], [state.version.id, saved.receipt.config.vars, saved.receipt.configSha256]);
 // Going back in Cloudflare: the refusal names both versions, and the recorded one deployed again there is accepted.
 const [recorded, older] = state.versions.map(row => row.id);
 const redeploy = async id => assert.ok((await h.provider.fetch(`https://api.cloudflare.com/client/v4/accounts/${h.credentials.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${saved.worker}/deployments`,
  { method: 'POST', headers: { Authorization: `Bearer ${h.credentials.CLOUDFLARE_API_TOKEN}` }, body: JSON.stringify({ strategy: 'percentage', versions: [{ version_id: id, percentage: 100 }] }) })).ok);
 grants = (await h.db.prepare('SELECT count(*) AS n FROM oa_owner_signins').first()).n;
 await redeploy(older);
 await refuses([], undefined, new RegExp(`owned-resource-replaced[^]*went back in Cloudflare to version ${older}[^]*First deploy version ${recorded} again at 100%`));
 await redeploy(recorded);
 await succeeds(saved.receipt.origin);
 const back = JSON.parse(await readFile(statePath, 'utf8'));
 assert.deepEqual(back.receipt.provider, { ...unpaired.receipt.provider, deploymentId: state.deployments[0].id });
 // An interrupted put-back holds sign-in too: the refusal is the command that finishes it.
 grants = (await h.db.prepare('SELECT count(*) AS n FROM oa_owner_signins').first()).n;
 await save({ ...back, pendingPutBack: { versionId: older, consumers: [], activating: true } });
 await refuses([], undefined, new RegExp(`First run [^\\n]*rer\\S* deploy --environment production [^\\n]*--put-back ${older}:`));
 await save(back);
 const settings = h.provider.state.settings;
 h.provider.state.settings = null;
 await refuses([], undefined, /owned-resource-replaced/);
 h.provider.state.settings = settings;
 h.provider.foreign.replaceWorker();
 await refuses([], undefined, /owned-resource-replaced/);
});

test('rer smoke proves a deployed copy: health and entry, then the declared core job as rer smoke\'s account on a TEST record it removes, whatever fails', async t => {
 const h = await hosted(t, { mailProof: true });
 const record = JSON.parse(await readFile(join(h.root, '.rer/deploy/production.json'), 'utf8')), origin = record.receipt.origin;
 const smoke = {
  job: 'Add a TEST item, read it back, remove it.', as: 'signed-in',
  steps: [
   { name: 'add a TEST item', method: 'POST', path: '/api/items', body: { name: '{test}', email: '{email}' }, expect: { status: 201 }, save: { item: '/id' }, record: 'TEST item {item}' },
   { name: 'read it back', method: 'GET', path: '/api/items/{item}', expect: { status: 200, text: '{test}' } },
  ],
  cleanup: [
   { name: 'remove it', method: 'DELETE', path: '/api/items/{item}', expect: { status: 204 }, removes: 'TEST item {item}' },
   { name: 'read back that it is gone', method: 'GET', path: '/api/items/{item}', expect: { status: 404 } },
  ],
 };
 const declare = value => writeFile(join(h.root, 'OPERATIONS.json'), JSON.stringify({ version: 2, project: 'tests/fixture', runtime: { requirements: [] }, requiredEnvironment: [], seedContract: { version: 1, profile: 'first-party', adapter: 'adapter.mjs' }, commands: { deploy: { argv: ['node', 'adapter.mjs'], inputs: ['adapter.mjs', 'deploy.json'], effects: 'Manage the test deployment.' } }, smoke: value }));
 await writeFile(join(h.root, '.node-version'), process.versions.node);
 await writeFile(join(h.root, 'adapter.mjs'), "export const commandAdapter = {deploy: Object.assign(async()=>{}, {declaration:'deploy.json'}), signInPath: '/signin'};");
 await declare(smoke);
 // The seed's own Worker at the network edge: Base operator-auth for /auth, its /health and
 // sign-in page, and a small item store that admits only a live admin session.
 const items = new Map(), seen = [];
 let broken = false, proofRequest, published, failedPath;
 const fetch = async (input, init = {}) => {
  const url = new URL(input);
  if (url.origin !== origin) return h.fetch(input, init);
  const method = init.method ?? 'GET', cookie = new Headers(init.headers).get('cookie') ?? undefined;
  seen.push(`${method} ${url.pathname}`);
  if (url.pathname === failedPath) return new Response(null, { status: 500 });
  if (url.pathname === MAIL_PROOF_PATH && method === 'POST') proofRequest = JSON.parse(init.body);
  // Published Workers as smoke meets them: one with no proof route (Balm or Pane today), one whose
  // sender the proof cannot verify, and one with mail off.
  if (published && url.pathname === MAIL_PROOF_PATH) {
   if (published === 'legacy') return new Response(null, { status: 404 });
   if (published === 'changed' && method === 'POST') return Response.json({ protocol: MAIL_PROOF_PROTOCOL,
    status: 'none', version: record.receipt.source.version, versionId: record.receipt.provider.versionId });
   return new Response(null, { status: published === 'missing-with-headers' ? 404 : 200, headers: {
    'rer-mail-proof': MAIL_PROOF_PROTOCOL, 'rer-mail-proof-availability': published === 'missing-with-headers' ? 'none' : published === 'changed' ? 'available' : published } });
  }
  if (url.pathname.startsWith('/auth/')) return h.app.call(url.pathname + url.search, { method, cookie, ...(init.body ? { input: JSON.parse(init.body) } : {}) });
  if (url.pathname === '/health') return Response.json({ ok: true, deployment: { sourceSha: record.receipt.source.sha, fingerprint: record.receipt.fingerprint } });
  if (url.pathname === '/signin') return new Response('<html><body><h1>Fixture Co</h1></body></html>', { headers: { 'content-type': 'text/html' } });
  const session = cookie && await (await h.app.call('/auth/session', { cookie })).json().catch(() => null);
  if (!['owner', 'admin'].includes(session?.operator?.role)) return Response.json({ error: 'operator role required' }, { status: 403 });
  const id = url.pathname.split('/')[3];
  if (method === 'POST') { const item = { id: `i${items.size + 1}`, ...JSON.parse(init.body), by: session.operator.email }; items.set(item.id, item); return Response.json(item, { status: 201 }); }
  if (method === 'DELETE') return items.delete(id) ? new Response(null, { status: 204 }) : Response.json({ error: 'not found' }, { status: 404 });
  if (broken && items.has(id)) return Response.json({ error: 'boom' }, { status: 500 });
  return items.has(id) ? Response.json(items.get(id)) : Response.json({ error: 'not found' }, { status: 404 });
 };
 const run = async (...args) => {
  const saved = { ...process.env }, lines = [];
  Object.assign(process.env, h.credentials);
  const network = t.mock.method(globalThis, 'fetch', fetch);
  const stdout = t.mock.method(process.stdout, 'write', text => { lines.push(String(text)); return true; });
  let exit;
  try { exit = await main(['smoke', '--cwd', h.root, '--json', ...args]); }
  finally {
   stdout.mock.restore(); network.mock.restore();
   for (const key of Object.keys(process.env)) if (!Object.hasOwn(saved, key)) delete process.env[key];
   Object.assign(process.env, saved);
  }
  const events = lines.join('').trim().split('\n').map(line => JSON.parse(line));
  return { exit, result: events.at(-1), error: events.find(event => event.event === 'error') };
 };
 const account = () => h.db.prepare("SELECT o.role, o.status, (SELECT count(*) FROM oa_sessions s WHERE s.operator_id=o.id AND s.revoked_at IS NULL) AS live FROM oa_operators o WHERE o.email='smoke@rer.invalid'").first();

 for (const kind of ['legacy', 'missing-with-headers', 'unverifiable', 'none']) {
  published = kind;
  const { exit, result } = await run(), mail = result.checks.at(-1);
  assert.deepEqual([exit, mail.ok, mail.ran], kind === 'none' ? [0, true, false] : [1, false, undefined], kind);
  for (const part of [record.receipt.worker, record.receipt.provider.versionId]) assert.ok(mail.detail.includes(part), `${kind}: ${mail.detail}`);
 }
 published = undefined;
 assert.equal(proofRequest, undefined, 'a Worker the proof cannot verify is never asked to send');
 published = 'changed';
 assert.equal((await run()).exit, 1, 'an available sender must confirm the signed request');
 published = undefined;
 const initial = await run('--company-name', 'Fixture Co');
 assert.equal(initial.exit, 0, 'the ordinary setup-token claim carries no verified address yet; that is expected, not a failure');
 assert.deepEqual(initial.result.checks.map(check => [check.name, check.ok, check.ran]), [['health', true, undefined], ['signed-out entry', true, undefined], ['company name', true, undefined], ['owner mail', true, false]]);
 assert.ok(initial.result.checks.at(-1).detail.includes(record.receipt.worker));
 assert.deepEqual(await h.app.mails(), []);
 // The core job still runs as the smoke's own admin account and cleans up.
 const job = initial.result.coreJob;
 assert.equal(job.session.member, 'smoke@rer.invalid');
 assert.deepEqual([job.created, job.removed, job.left], [['TEST item i1'], ['TEST item i1'], []]);
 assert.equal(items.size, 0, 'the TEST record is gone');
 assert.deepEqual({ ...await account() }, { role: 'admin', status: 'inactive', live: 0 }, 'the smoke account holds no access between runs');

 // Confirm the current owner's native link, then prove the deployed Cloudflare sender via smoke.
 await installMailAuthority(h.db);
 assert.equal((await h.app.call('/auth/magic-link', { method: 'POST', input: { email: 'owner@example.com' } })).status, 202);
 const confirmed = await h.app.call('/auth/confirm', { method: 'POST', input: { token: (await h.app.link()).searchParams.get('token') } });
 assert.equal(confirmed.status, 303);
 const confirmationCount = (await h.app.mails()).length;
 assert.equal(confirmationCount, 1);
 for (const [path, name, args] of [['/health', 'health', []], ['/signin', 'signed-out entry', []], [undefined, 'company name', ['--company-name', 'Wrong company']]]) {
  failedPath = path;
  const before = seen.length;
  const failure = await run(...args);
  assert.equal(failure.exit, 1);
  assert.equal(failure.result.checks.find(check => check.name === name).ok, false);
  assert.equal(failure.result.checks.at(-1).ran, false);
  assert.ok(seen.slice(before).every(request => !request.endsWith(MAIL_PROOF_PATH)));
  assert.equal((await h.app.mails()).length, confirmationCount);
 }
 const mailed = (await run()).result.checks.at(-1);
 assert.deepEqual([mailed.ok, mailed.worker, mailed.versionId, mailed.mode, mailed.providerMessageId], [true, record.receipt.worker, record.receipt.provider.versionId, 'cloudflare', 'fixture']);
 const post = input => h.app.call(MAIL_PROOF_PATH, { method: 'POST', input });
 assert.equal((await post({ ...proofRequest, email: 'member@example.com' })).status, 403);
 assert.equal((await post({ ...proofRequest, signature: '0'.repeat(64) })).status, 403);
 assert.equal((await post(proofRequest)).status, 403, 'a signed request is spent once');
 assert.deepEqual((await h.app.mails()).slice(confirmationCount).map(message => message.to), [['owner@example.com']]);
 // A broken route is caught and said plainly, and cleanup still removes what was created.
 broken = true;
 const failed = await run();
 assert.equal(failed.exit, 1);
 const step = failed.result.coreJob.steps.find(item => !item.ok);
 assert.deepEqual([step.name, step.status], ['read it back', 500]);
 assert.match(step.detail, /HTTP 500.*boom/);
 assert.deepEqual([failed.result.coreJob.removed.length, items.size], [1, 0]);
 assert.equal((await account()).status, 'inactive');
 // An owner who changes rer's smoke account keeps that choice: the next run signs nothing in.
 await h.db.prepare("UPDATE oa_operators SET version=version+1 WHERE email='smoke@rer.invalid'").run();
 const kept = await run();
 assert.equal(kept.exit, 1);
 assert.match(kept.result.coreJob.session.detail, /not as rer smoke last left it/);
 assert.deepEqual([(await account()).status, items.size], ['inactive', 0]);
 // Declarations that would leave a record behind, or write to one this run did not create, are refused before any request.
 seen.length = 0;
 for (const [declaration, refusal] of [
  [{ ...smoke, cleanup: [] }, /no cleanup step removes it/],
  [{ ...smoke, steps: [...smoke.steps, { name: 'write elsewhere', method: 'POST', path: '/api/items', body: { name: 'Jane Real' } }] }, /writes without creating a TEST record/],
  [{ ...smoke, cleanup: [...smoke.cleanup, { name: 'remove another', method: 'DELETE', path: '/api/items/42', removes: 'item 42' }] }, /writes without naming a TEST record/],
  [{ ...smoke, cleanup: [...smoke.cleanup, { name: 'remove another by query', method: 'DELETE', path: '/api/items/42?ref={item}', removes: 'item 42' }] }, /writes without naming a TEST record/],
 ]) {
  await declare(declaration);
  const refused = await run();
  assert.equal(refused.exit, 1);
  assert.match(refused.error.message, refusal);
 }
 assert.deepEqual(seen, []);
 // A seed with no declaration gets the generic checks and says so, both in --json and human output.
 await writeFile(join(h.root, 'OPERATIONS.json'), JSON.stringify({ ...JSON.parse(await readFile(join(h.root, 'OPERATIONS.json'), 'utf8')), smoke: undefined }));
 const plain = await run('--company-name', 'Fixture Co');
 assert.deepEqual([plain.exit, plain.result.ok, plain.result.coreJob.declared, plain.result.coreJob.ran], [0, true, false, false]);
 assert.deepEqual(plain.result.ran, ['health', 'signed-out entry', 'company name', 'owner mail']);
 assert.match(plain.result.coreJob.detail, /declares no smoke.*only the generic checks ran/);
 // Human output always prints what it ran and that no smoke was declared.
 const humanLines = [];
 const humanNet = t.mock.method(globalThis, 'fetch', fetch);
 const humanOut = t.mock.method(process.stdout, 'write', text => { humanLines.push(String(text)); return true; });
 let humanExit;
 try { humanExit = await main(['smoke', '--cwd', h.root, '--company-name', 'Fixture Co']); }
 finally { humanOut.mock.restore(); humanNet.mock.restore(); }
 assert.equal(humanExit, 0);
 assert.match(humanLines.join(''), /NOT DECLARED core job: this seed declares no smoke/);
 assert.match(humanLines.join(''), /ran: health, signed-out entry, company name, owner mail/);
 // Without --company-name, smoke says it had no failures but did not run company name (never "Smoke passed").
 const notRunLines = [];
 const notRunNet = t.mock.method(globalThis, 'fetch', fetch);
 const notRunOut = t.mock.method(process.stdout, 'write', text => { notRunLines.push(String(text)); return true; });
 let notRunExit;
 try { notRunExit = await main(['smoke', '--cwd', h.root]); }
 finally { notRunOut.mock.restore(); notRunNet.mock.restore(); }
 assert.equal(notRunExit, 0);
 assert.match(notRunLines.join(''), /Smoke had no failures but did not run company name/);
 assert.doesNotMatch(notRunLines.join(''), /Smoke passed/);
 const beforeChange = (await h.app.mails()).length;
 await h.db.prepare("UPDATE oa_operators SET email='member-reassigned@example.com' WHERE role='owner'").run();
 const changed = await run();
 assert.equal(changed.exit, 0, 'the changed address awaits fresh verification: owner mail is NOT RUN, expected, no failure');
 assert.ok(changed.result.checks.at(-1).detail.includes(record.receipt.worker));
 assert.equal((await h.app.mails()).length, beforeChange);
 const plainUnverified = await run();
 assert.deepEqual([plainUnverified.exit, plainUnverified.result.coreJob.declared], [0, false]);
 await h.db.prepare("UPDATE oa_operators SET email='owner@example.com' WHERE role='owner'").run();
 assert.equal((await run()).exit, 0, 'returning to the old address awaits fresh local verification: owner mail is NOT RUN');
 assert.equal((await h.app.mails()).length, beforeChange);
 // With no declared operation and no applicable generic checks, smoke fails saying the seed declares no smoke.
 const emptyLines = [];
 const empty = await smokeCommand(await resolveProject(h.root), { environment: 'production', json: false }, { human: line => emptyLines.push(line) }, { fetch, genericChecks: false });
 assert.deepEqual([empty.ok, empty.result.ran, empty.result.coreJob.declared, empty.result.coreJob.ok], [false, [], false, false]);
 assert.match(empty.result.coreJob.detail, /declares no smoke/);
 assert.match(emptyLines.join('\n'), /FAIL core job: this seed declares no smoke/);
 // A checkout pinned to an older @runeditrun/rer package routes smoke to the current launcher's dispatcher.
 await mkdir(join(h.root, 'node_modules/@runeditrun/rer'), { recursive: true });
 await writeFile(join(h.root, 'package.json'), JSON.stringify({ devDependencies: { '@runeditrun/rer': '0.2.178' } }));
 await writeFile(join(h.root, 'node_modules/@runeditrun/rer/package.json'), JSON.stringify({ name: '@runeditrun/rer', version: '0.2.178' }));
 assert.match(await ownEntry(h.root, ['smoke', '--json']) ?? '', /bin\/rer\.mjs$/);
 await proveProductionRelaySmoke(t);
 const { nativeMailAdoption } = await import('../modules/operator-auth/tests/native/mail-adoption.mjs');
 await nativeMailAdoption(t);
});
