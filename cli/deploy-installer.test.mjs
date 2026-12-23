import assert from 'node:assert/strict';
import test from 'node:test';
import { createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto';
import { readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { agentGrantCommand } from './agent-grant.mjs';
import { issueInstallerGrant, installerPrincipal } from '../modules/agent-door/installer-grants.ts';
import { operatorAuthPeople } from '../modules/agent-door/operator-people.ts';
import { claimedInstallerFixture } from './fixtures/installer-deploy.mjs';

test('a claimed release provisions the Business’s signing key and keeps it across that Business’s re-Connect', async t => {
  const f = await claimedInstallerFixture(t);
  assert.equal((await f.read()).installerKey,undefined);
  delete process.env.RER_BUSINESS_GRANT;
  assert.notEqual(await f.run(),0);
  process.env.RER_BUSINESS_GRANT = 'fixture-deploy';
  f.access.business = 'another-business';
  const before = f.provider.state.writes.length;
  assert.notEqual(await f.run(),0);
  f.access.business = 'biz_fixture';
  f.access.available = false;
  assert.notEqual(await f.run(),0);
  f.access.available = true;
  assert.equal(f.provider.state.writes.length,before);
  assert.equal((await f.read()).installerKey,undefined);

  f.provider.fail('PUT',/^\/workers\/scripts\/fixture-production$/,{afterApply:true,status:503,unreadable:true});
  assert.notEqual(await f.run(),0);
  const file = await f.keyFile();
  const proveKey = async () => {
    const {kid,jwk} = JSON.parse(await readFile(file,'utf8'));
    const publicJwk = f.publicRing()[kid];
    assert.deepEqual(Object.keys(publicJwk).sort(),['crv','kty','x','y']);
    const message = randomBytes(32);
    assert.ok(verify('sha256',message,createPublicKey({key:publicJwk,format:'jwk'}),
      sign('sha256',message,createPrivateKey({key:jwk,format:'jwk'}))));
  };
  assert.equal((await stat(file)).mode & 0o777,0o600);
  await proveKey();
  const kid = (await f.read()).installerKey.kid;
  assert.equal(await f.run(),0);
  assert.equal(await f.run(),0);
  const scope = 'happytohelp.drafts.prepare', grantFile = join(f.root,'.rer','deploy','grant.json');
  const options = () => {
    const db = f.db(), people = operatorAuthPeople({db});
    const sponsor = async () => people.person((await db.prepare('SELECT claim_id FROM oa_bootstrap').first()).claim_id);
    return {db, people, origin:f.origin, installer:{keys:f.publicRing(), sponsor, jobs:[{id:'support-drafts',scopes:[scope]}]}};
  };
  assert.equal(await agentGrantCommand(['issue','--origin',f.origin,'--key',file,'--job','support-drafts','--scope',scope,
    '--agent-id','manager','--agent-name','Fixture manager','--out',grantFile], {log() {},
    fetch:(url,init) => issueInstallerGrant({now:Date.now,options:options()}, new Request(url,init))}),0);
  const {token, id} = JSON.parse(await readFile(grantFile,'utf8'));
  const checkGrant = async () => {
    const principal = await installerPrincipal(options(), token);
    assert.equal(principal?.clientId,'installer-grant:'+id);
    assert.deepEqual(principal.scopes,[scope]);
  };
  await checkGrant();
  f.update();
  const entered = Promise.withResolvers(), resume = Promise.withResolvers();
  f.access.onStatus = async () => { entered.resolve(); await resume.promise; };
  const deploying = f.run();
  let concurrent;
  try {
    await Promise.race([entered.promise,deploying.then(() => { throw Error('update finished before authority check'); })]);
    concurrent = f.run();
  } finally { resume.resolve(); delete f.access.onStatus; }
  assert.deepEqual(await Promise.all([deploying,concurrent]),[0,0]);
  assert.equal((await f.read()).installerKey.kid,kid);
  await proveKey();
  const writes = f.provider.state.writes.length;
  await rename(file,file+'.held');
  assert.notEqual(await f.run(),0);
  await rename(file+'.held',file);
  f.access.executor = 'another-manager';
  assert.notEqual(await f.run(),0);
  assert.equal(f.provider.state.writes.length,writes);
  assert.equal(f.claimCount(),1);
  await checkGrant();
  await proveKey();

  // The key is the Business's: the same Business re-Connected as a new executor updates with it.
  await f.pair('biz_fixture','exe_reconnected');
  f.update();
  assert.equal(await f.run(),0);
  assert.ok(f.provider.state.writes.length > writes);
  assert.equal((await f.read()).installerKey.kid,kid);
  await proveKey();
  // Another Business, even one the issuer now names for this installation, never takes it over.
  const reconnected = f.provider.state.writes.length;
  await f.pair('biz_other','exe_other');
  f.update();
  assert.notEqual(await f.run(),0);
  assert.equal(f.provider.state.writes.length,reconnected);
  assert.equal((await f.read()).installerKey.kid,kid);
  // Unpairing asks nothing of a Business: it ends the pairing and the Business's signing key with it.
  delete process.env.RER_BUSINESS_GRANT;
  for (const name of Object.keys(process.env)) if (name.startsWith('RER_OWNER_CLAIM_') || name === 'RER_BUSINESS_TRUST') delete process.env[name];
  assert.equal(await f.run('--unpair'),0);
  assert.equal((await f.read()).installerKey,undefined);
  assert.ok(!f.provider.state.version.resources.bindings.some(row => ['RER_AGENT_INSTALLER_KEYS','RER_OWNER_CLAIM_INSTALLATION_ID'].includes(row.name)));
  f.update();
  assert.equal(await f.run(),0);
});
