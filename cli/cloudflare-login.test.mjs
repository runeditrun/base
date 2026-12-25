import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { main } from './main.mjs';
import { claimedInstallerFixture } from './fixtures/installer-deploy.mjs';
import { ownerLogin } from './fixtures/owner-login.mjs';

test('a company that gave its Business no authorization installs, pairs, updates, puts back and unpairs its tool on its owner’s own Cloudflare login, and still deploys on a grant', async t => {
  const output = [], builds = globalThis[Symbol.for('fixture.builds')] = [];
  for (const stream of [process.stdout,process.stderr]) t.mock.method(stream,'write',chunk => { output.push(String(chunk)); return true; });
  const said = () => output.splice(0).join('');
  let login, f, everything = '';
  const command = async (...args) => { const code = await main([args[0],'--cwd',f.root,'--json',...args.slice(1)]), text = said(); everything += text; return {code,text}; };
  const succeeds = async (...args) => { const {code,text} = await command(...args); assert.equal(code,0,text); return text; };
  const grant = {};
  f = await claimedInstallerFixture(t,'support-drafts',{arrange:async ({root,provider}) => {
    login = await ownerLogin(t,{root,provider});
    for (const name of Object.keys(process.env)) if (/^(CLOUDFLARE_|RER_BUSINESS_GRANT$|RER_OWNER_CLAIM_)/.test(name)) { grant[name] = process.env[name]; delete process.env[name]; }
    const adapter = join(root,'adapter.mjs');
    await writeFile(adapter,(await readFile(adapter,'utf8')).replace('run:async()=>{}',"run:async()=>{globalThis[Symbol.for('fixture.builds')].push(process.env.CLOUDFLARE_API_TOKEN ?? process.env.RER_OWNER_PROOF_SECRET)}"));
    execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.test','-c','commit.gpgsign=false','commit','-qam','Record what a build sees'],{cwd:root});
    // A login that sees several accounts installs nothing until the owner has said which.
    login.accounts.push({id:'b'.repeat(32),name:'Another Company'});
    assert.equal(await main(['deploy','--cwd',root,'--json']),4);
    const refusal = said();
    for (const {id,name} of login.accounts) assert.ok(refusal.includes(name) && refusal.includes(id));
    assert.deepEqual([provider.state.writes,builds],[[],[]]);
    process.env.CLOUDFLARE_ACCOUNT_ID = provider.accountId;
  }});
  everything += said();
  f.access.granted = false;
  // The deployment record names the account from here on.
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  const {state} = f.provider, held = () => state.version.resources.bindings.map(row => row.name);
  assert.equal((await f.read()).accountId,f.provider.accountId);
  assert.ok(!held().includes('RER_OWNER_CLAIM_ISSUER'));

  const trust = {RER_OWNER_CLAIM_ISSUER:f.issuer, RER_OWNER_CLAIM_INSTALLATION_ID:f.installationId, RER_OWNER_CLAIM_APP_ORIGIN:f.origin, RER_OWNER_CLAIM_PUBLIC_KEYS:'{"k1":{"kty":"EC"}}',
    RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:f.issuer,subject:f.installationId,audience:f.origin,email:'owner@workspace.example',keys:{k1:{kty:'EC'}}}),
    // Such a company's pairing also carries the secret its tool proves itself with.
    RER_OWNER_PROOF_SECRET:randomBytes(32).toString('base64url')};
  const proof = () => state.secrets.find(row => row.name === 'RER_OWNER_PROOF_SECRET')?.value, secret = trust.RER_OWNER_PROOF_SECRET;
  Object.assign(process.env,trust);
  await succeeds('deploy','--pair');
  for (const name of Object.keys(trust)) delete process.env[name];
  assert.ok(held().includes('RER_BUSINESS_TRUST') && proof() === secret);

  // The login's token runs out in the middle of an update: Wrangler renews it and the update goes on.
  f.update();
  Object.assign(login,{used:new Set(),expireAt:2});
  await succeeds('deploy');
  assert.equal(login.used.size,2);
  assert.ok(held().includes('RER_BUSINESS_TRUST') && (await f.read()).installerKey);
  const before = state.version.id;
  f.update();
  await succeeds('deploy');
  assert.notEqual(state.version.id,before);
  await succeeds('deploy','--put-back',before);
  assert.equal(state.deployments[0].versions[0].version_id,before);
  assert.equal(proof(),secret);

  // The owner signs out in the middle of one: it stops, and the same command finishes it once they are signed in.
  f.update();
  Object.assign(login,{expireAt:1,ends:true});
  const stopped = await command('deploy');
  assert.notEqual(stopped.code,0);
  assert.match(stopped.text,/cloudflare --login/);
  login.signIn();
  await succeeds('deploy');
  assert.match(await succeeds('signin'),/"link":/);
  await succeeds('deploy','--unpair');
  assert.ok(!held().some(name => name.startsWith('RER_OWNER_') || name === 'RER_BUSINESS_TRUST') && !proof());

  // A deploy reads the company's own facts from its Business and nothing else. The key went to Cloudflare only: the
  // stand-in Business takes no other credential than its own, and no output, file or build has it. The proof secret went
  // to the Worker only.
  assert.deepEqual([...new Set(f.access.asked)],['read_handover']);
  assert.ok(builds.length > 3 && builds.every(value => value === undefined));
  for (const value of ['owner-login-token',secret]) {
    assert.ok(!everything.includes(value));
    assert.throws(() => execFileSync('grep',['-rlF','--',value,f.root]),error => error.status === 1);
  }

  // The same company on a grant: the credential the Business lends is used, and nobody asks for the login.
  Object.assign(process.env,grant,trust);
  f.access.granted = true;
  const asked = await login.asked();
  login.used.clear();
  for (const release of ['pairs it again','updates it']) {
    f.update();
    assert.equal((await command('deploy')).code,0,release);
  }
  assert.ok(f.access.asked.includes('installation.status') && held().includes('RER_AGENT_INSTALLER_KEYS') && proof() === secret);
  assert.deepEqual([login.used.size,await login.asked()],[0,asked]);
});
