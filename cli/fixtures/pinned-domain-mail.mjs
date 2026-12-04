import { checkScopedRetry } from './domain-deploy-retry.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkDomainSecretCopy } from './domain-secret-copy.mjs';
import { checkDomainOwnerSignin } from './domain-owner-signin.mjs';
import { buildPackage } from '../../scripts/rer-package.mjs';
import { main as owner } from '../../modules/deploy-kit/owner-cli.mjs';
import { deployProviderFixture } from './deploy-provider.mjs';

// Exercise the packaged launcher with the actual released hook and no API key for mail.
export async function checkPinnedDomainMail(t, bindings, sender, lastPlan) {
 const f = await deployProviderFixture(t, { vars: { MAIL_PROVIDER: 'none' }, secrets: [...['ALPHA','BETA'].map(binding => ({binding,environment:binding,optional:true})), {binding:'OWNER_EMAIL', environment:'OWNER_EMAIL', optional:true}, {binding:'MAIL_PROVIDER', environment:'PRODUCT_MAIL_MODE', optional:true}], r2: [], d1: [{ binding: 'DB' }] });
 const bundle = await mkdtemp(join(tmpdir(), 'rer-domain-launcher-'));
 t.after(() => rm(bundle, { recursive: true, force: true }));
 const archive = await buildPackage(resolve(import.meta.dirname, '../..'), bundle);
 const runPackaged = async (args, expectedCode = 0) => {
  // bin/rer.mjs is a process entry point. Each invocation gets a fresh module
  // tree so its top-level dispatcher runs again, with fetch still at the fake edge.
  const installation = await mkdtemp(join(bundle, 'invocation-'));
  execFileSync('tar', ['-xzf', archive, '-C', installation]);
  const argv = process.argv, cwd = process.cwd(), pwd = process.env.PWD, exitCode = process.exitCode;
  try {
   const { main } = await import(pathToFileURL(join(installation, 'package/global/main.mjs')));
   await main([...args, '--cwd', f.root, '--json']);
   assert.equal(process.exitCode, expectedCode);
  } finally { process.argv = argv; process.chdir(cwd); process.env.PWD = pwd; process.exitCode = exitCode; }
 };
 const pin = dirname(fileURLToPath(import.meta.resolve('rer-domain-pin/package.json')));
 await mkdir(join(f.root, 'node_modules/@runeditrun'), { recursive: true });
 await symlink(pin, join(f.root, 'node_modules/@runeditrun/rer'));
 const manifest = join(f.root, 'package.json');
 await writeFile(manifest, JSON.stringify({ ...JSON.parse(await readFile(manifest)), devDependencies: { '@runeditrun/rer': '0.2.190' } }));
 const setup = { schema: 1, title: 'Fixture', groups: [], fields: [{ name: 'IDENTITY_PROVIDER', kind: 'url', label: 'Identity provider', required: false }],
  steps: [{ type: 'extension', id: 'workspace' }], dependencies: [{ interface: 'oidc-provider@1', optional: true, cardinality: 1,
   address: 'IDENTITY_PROVIDER', paths: ['/auth/oidc/auth/callback', '/auth/oidc/auth/logout'] }] };
 await writeFile(join(f.root, 'fixture-setup.json'), JSON.stringify(setup));
 execFileSync('git', ['add', 'fixture-setup.json'], { cwd: f.root });
 await writeFile(join(f.root, 'adapter.mjs'), `import { ownerDeploy } from '@runeditrun/rer/deploy';
 import { appendFile } from 'node:fs/promises';
 const lifecycle = { setup: { manifestFile: 'fixture-setup.json' }, run: root => appendFile(root + '/dist/builds', 'build\\n'), settings: {}, hooks: {}, mailOffSignIn: 'rer signin' };
 export const commandAdapter = { ...lifecycle, deploy: ownerDeploy('deploy.json', lifecycle) };`);
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'Use released built-in hook'], { cwd: f.root });
 const envFile = join(f.root, 'deploy.env');
 const answer = `MAIL_PROVIDER=cloudflare\nMAIL_FROM=${sender}\nMAIL_SEND_EMAIL=${JSON.stringify(bindings)}\n`;
 await writeFile(envFile, answer, { mode: 0o600 });
 const ownerEmail = 'owner@workspace.example';
 delete process.env.OWNER_EMAIL;
 assert.equal(await f.run('--env-file', 'deploy.env'), 4, 'an unresolved first owner needs SSO or an unrestricted destination');
 process.env.OWNER_EMAIL = 'elsewhere@workspace.example';
 assert.equal(await f.run('--env-file', 'deploy.env'), 4, 'the default owner field applies without an owner-claim step');
 assert.equal(f.provider.state.writes.length, 0);
 await assert.rejects(readFile(join(f.root, 'dist/builds')), { code: 'ENOENT' });
 const issuer = 'https://sso.workspace.example';
 const ssoAnswers = join(f.root, 'sso.json');
 await writeFile(ssoAnswers, JSON.stringify({IDENTITY_PROVIDER: issuer}), {mode:0o600});
 const args = ['--env-file','deploy.env','--answers','sso.json'];
 const approval = 'sso-approval.json';
 const previous = process.env.RER_LINK_TOKEN_FILE;
 try {
  process.env.RER_LINK_TOKEN_FILE = approval;
  const origin = 'https://fixture-production.fixture-account.workers.dev';
  const file = {interface:'oidc-provider@1', issuer, origin, callbacks:[origin+'/.well-known/rer-link/callback', ...setup.dependencies[0].paths.map(path => origin+path)],
   token:'local-fixture-approval', issuedAt:Date.now()-1000, expiresAt:Date.now()+600000};
  await writeFile(join(f.root,approval), JSON.stringify({...file, origin:issuer}), {mode:0o600});
  assert.equal(await f.run(...args), 3, 'a first upload needs an approval for its own origin');
  await writeFile(join(f.root,approval), JSON.stringify(file));
  assert.equal(await f.run(...args), 4, 'an approval awaiting its first link cannot replace owner mail');
  assert.equal(f.provider.state.writes.length, 0);
  await assert.rejects(readFile(join(f.root, 'dist/builds')), {code:'ENOENT'});
 } finally {
  if (previous === undefined) delete process.env.RER_LINK_TOKEN_FILE; else process.env.RER_LINK_TOKEN_FILE = previous;
 }
 process.env.OWNER_EMAIL = ownerEmail;
 const setupPath = join(f.root, 'fixture-setup.json');
 // For a direct caller the bootstrap manifest, not an unrelated OWNER_EMAIL
 // input, names the mailbox that must actually be bound on the first upload.
 await writeFile(setupPath, JSON.stringify({...setup, fields:[...setup.fields,
  {name:'COMPANY_OWNER', label:'Owner', kind:'email', required:true, prefill:'account-email'},
  {name:'SETUP_TOKEN', label:'Setup token', kind:'secret', required:true, ownerVisible:true, generate:'hex'}],
  steps:[{type:'owner-claim', mode:'setup-token', emailField:'COMPANY_OWNER', tokenField:'SETUP_TOKEN'}]}));
 const git = (...args) => execFileSync('git', ['-c','user.name=Fixture','-c','user.email=fixture@example.test', '-c','commit.gpgsign=false', ...args], {cwd:f.root});
 git('commit','-qam','Declare a different bootstrap binding');
 const direct = ['deploy','--environment','production','--declaration','deploy.json'];
 await assert.rejects(owner(direct, {...process.env, COMPANY_OWNER:ownerEmail, MAIL_PROVIDER:'cloudflare', MAIL_FROM:sender, MAIL_SEND_EMAIL:JSON.stringify(bindings)}, {cwd:f.root}), /allowed_destination_addresses.*COMPANY_OWNER/);
 assert.equal(f.provider.state.writes.length, 0);
 await writeFile(setupPath, JSON.stringify(setup));
 git('commit','-qam','Use the normal owner field');
 await runPackaged(['deploy', '--env-file', 'deploy.env']);
 const bound = () => f.provider.state.settings.bindings.filter(item => ['EMAIL','MAIL_PROVIDER','MAIL_FROM'].includes(item.name));
 const expected = [
  { type: 'plain_text', name: 'MAIL_PROVIDER', text: 'cloudflare' },
  { type: 'plain_text', name: 'MAIL_FROM', text: sender },
  { type: 'send_email', ...bindings[0] },
 ];
 assert.deepEqual(bound(), expected);
 const buildLog = () => readFile(join(f.root, 'dist/builds'), 'utf8');
 const kit = (verb, env, ...args) => owner([verb, '--environment', 'production', '--declaration', 'deploy.json', ...args], env, { cwd: f.root });
 const db = f.provider.state.databases[0].db;
 db.exec("CREATE TABLE oa_operators(id TEXT, role TEXT, status TEXT, email TEXT, created_at INTEGER); CREATE TABLE oa_bootstrap(claim_id TEXT)");
 db.prepare("INSERT INTO oa_operators VALUES('owner','owner','active',?,2)").run(ownerEmail);
 db.exec("INSERT INTO oa_bootstrap VALUES('owner')");
 await kit('record-owner', process.env, '--outcome', 'claimed');
 delete process.env.OWNER_EMAIL;
 let writes = f.provider.state.writes.length;
 assert.equal(await f.run(), 0, 'credentials alone keep the domain grant and resolve the claimed owner');
 await kit('deploy', process.env);
 assert.deepEqual(bound(), expected);
 assert.equal(f.provider.state.writes.length, writes);
 await assert.rejects(kit('deploy', { ...process.env, MAIL_PROVIDER: 'cloudflare', MAIL_FROM: sender }), /already has an EMAIL binding/);
 const statePath = join(f.root, '.rer/deploy/production.json');
 const stateText = await readFile(statePath, 'utf8');
 const interrupted = JSON.parse(stateText);
 delete interrupted.ownerClaim;
 delete interrupted.receipt;
 interrupted.pendingUpload = {fingerprint:'fixture'};
 await writeFile(statePath, JSON.stringify(interrupted));
 process.env.OWNER_EMAIL = ownerEmail;
 assert.equal(await f.run('--env-file', 'deploy.env'), 4);
 await writeFile(statePath, stateText);
 const detached = JSON.parse(stateText);
 detached.receipt.config.d1_databases = [];
 await writeFile(statePath, JSON.stringify(detached));
 const callsBefore = f.provider.state.calls.length;
 await assert.rejects(kit('deploy', process.env), /allowed_destination_addresses/);
 assert.ok(!f.provider.state.calls.slice(callsBefore).some(call => call.path.endsWith('/query')));
 await writeFile(statePath, stateText);
 assert.equal(f.provider.state.writes.length, writes);
 await checkDomainOwnerSignin(f.root, bound(), ownerEmail, runPackaged);

 // Even a matching local owner cannot stand in for a changed live owner.
 const changedOwner = 'changed@workspace.example';
 db.prepare("UPDATE oa_operators SET email=? WHERE id='owner'").run(changedOwner);
 process.env.OWNER_EMAIL = ownerEmail;
 const beforeRefusal = await buildLog();
 assert.equal(await f.run('--env-file', 'deploy.env'), 4);
 await assert.rejects(kit('deploy', process.env), /allowed_destination_addresses/);
 assert.equal(await buildLog(), beforeRefusal);
 assert.equal(f.provider.state.writes.length, writes);
 // An SSO selection from this deployment's answers is checked against the hosted link.
 const savedFetch = globalThis.fetch;
 let statusChecks = 0, enabled = true, linkedIssuer = 'https://other.workspace.example';
 try {
  globalThis.fetch = (url, init) => {
   if (new URL(url).pathname !== '/auth/dependencies/status') return savedFetch(url, init);
   statusChecks++;
   return Response.json({ links: [{ interface: 'oidc-provider@1', issuer: linkedIssuer, linked: true, signInEnabled: enabled }] });
  };
  assert.equal(await f.run('--env-file', 'deploy.env', '--answers', 'sso.json'), 4);
  linkedIssuer = issuer;
  enabled = false;
  assert.equal(await f.run('--env-file', 'deploy.env', '--answers', 'sso.json'), 4);
  assert.equal(await buildLog(), beforeRefusal);
  assert.equal(f.provider.state.writes.length, writes);
  enabled = true;
  db.exec("CREATE TABLE rer_dependency_link(interface TEXT PRIMARY KEY, issuer TEXT, needs_relink INTEGER)");
  db.prepare("INSERT INTO rer_dependency_link VALUES('oidc-provider@1',?,0)").run(issuer);
  assert.equal(await f.run('--env-file', 'deploy.env', '--answers', 'sso.json'), 0);
  const path = join(f.root, 'deploy.json'), original = await readFile(path);
  for (const d1 of [[], [{binding:'NEW_DB'}]]) {
   await writeFile(path, JSON.stringify({...JSON.parse(original), d1}));
   git('commit','-qam','Change the candidate database');
   assert.equal(await f.run(...args), 4, 'SSO on the previous database cannot admit the new plan');
   assert.equal(f.provider.state.writes.length, writes);
  }
  await writeFile(path, original);
  git('commit','-qam','Retain the linked database');
 } finally { globalThis.fetch = savedFetch; }
 assert.ok(statusChecks >= 3);
 const afterSsoBuild = await buildLog();
 db.prepare("UPDATE oa_operators SET email=? WHERE id='owner'").run(ownerEmail);

 const declarationPath = join(f.root, 'deploy.json');
 const declaration = JSON.parse(await readFile(declarationPath));
 const commitGrant = async grant => {
  await writeFile(declarationPath, JSON.stringify({ ...declaration, vars: { MAIL_PROVIDER: 'cloudflare', MAIL_FROM: sender }, send_email: [grant] }));
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'Change committed grant'], { cwd: f.root });
 };
 const grant = bindings[0];
 const broadSender = { ...grant, allowed_sender_addresses: [...grant.allowed_sender_addresses, 'extra@workspace.example'] };
 const { allowed_destination_addresses, ...allDestinations } = grant;
 const observedGrant = f.provider.state.settings.bindings.find(row => row.name === 'EMAIL');
 delete observedGrant.allowed_destination_addresses;
 await commitGrant({ ...grant, allowed_destination_addresses: [...allowed_destination_addresses, changedOwner] });
 await assert.rejects(kit('deploy', process.env), /new EMAIL sending authority/);
 observedGrant.allowed_destination_addresses = [...allowed_destination_addresses];
 for (const wider of [broadSender, { ...grant, allowed_destination_addresses: [...allowed_destination_addresses, changedOwner] }, allDestinations]) {
  await commitGrant(wider);
  assert.equal(await f.run(), 4, 'source alone cannot broaden either side of the live grant');
  await assert.rejects(kit('deploy', process.env), /new EMAIL sending authority/);
  assert.equal(await buildLog(), afterSsoBuild);
  assert.deepEqual(bound(), expected);
  assert.equal(f.provider.state.writes.length, writes);
 }
 await writeFile(envFile, answer.replace(JSON.stringify(bindings), JSON.stringify([allDestinations])));
 assert.equal(await f.run('--env-file', 'deploy.env'), 0, 'a fresh complete answer authorizes the wider grant');
 assert.deepEqual(bound().find(row => row.name === 'EMAIL'), { type: 'send_email', ...allDestinations });

 await writeFile(envFile, 'PRODUCT_MAIL_MODE=none\n');
 const calls = f.provider.state.calls.length;
 assert.equal(await f.run('--dry-run', '--env-file', 'deploy.env'), 0);
 assert.equal(f.provider.state.calls.length, calls);
 const plan = await kit('local-plan', { PRODUCT_MAIL_MODE: 'none' });
 assert.equal(plan.plan.send_email, undefined);
 assert.ok(plan.plan.vars.includes('MAIL_PROVIDER'));
 assert.equal(await f.run('--env-file','deploy.env'), 0, 'explicit off removes a committed grant');
 assert.ok(!bound().some(item => item.type === 'send_email'));
 await writeFile(envFile, '');
 const afterOff = f.provider.state.calls.length;
 assert.equal(await f.run('--dry-run'), 0);
 assert.equal(lastPlan().send_email, undefined);
 assert.equal(f.provider.state.calls.length, afterOff);
 const credentials = {CLOUDFLARE_ACCOUNT_ID:process.env.CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN:process.env.CLOUDFLARE_API_TOKEN};
 for (const name of Object.keys(credentials)) delete process.env[name];
 try {
  await runPackaged(['deploy','--dry-run']);
  assert.equal(lastPlan().send_email, undefined);
  assert.equal((await kit('local-plan', {})).plan.send_email, undefined);
  assert.equal(f.provider.state.calls.length, afterOff);
 } finally { Object.assign(process.env, credentials); }
 assert.equal(await f.run(), 0, 'a committed grant stays off on a plain deploy');
 assert.ok(!bound().some(item => item.type === 'send_email'));
 assert.deepEqual(bound().find(item => item.name === 'MAIL_PROVIDER'), { name: 'MAIL_PROVIDER', type: 'plain_text', text: 'none' });
 writes = f.provider.state.writes.length;
 f.provider.state.settings.bindings.push({ type: 'send_email', ...allDestinations });
 await assert.rejects(kit('health', { ...process.env, MAIL_PROVIDER: 'none' }), /binding-readback-mismatch/);
 assert.equal(f.provider.state.writes.length, writes);
 f.provider.state.settings.bindings.pop();
 await commitGrant(grant);
 await writeFile(envFile, answer);
 assert.equal(await f.run('--env-file', 'deploy.env'), 0);
 await checkDomainSecretCopy(kit, f.provider);

 await checkScopedRetry({f, git, declarationPath, declaration, grant, envFile, answer, bindings, db, ownerEmail, changedOwner, statePath, runPackaged});
}
