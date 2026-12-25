import assert from 'node:assert/strict';
import test from 'node:test';
import { savedSecrets } from './deploy-secrets.mjs';
import { claimedInstallerFixture } from './fixtures/installer-deploy.mjs';
import { linkNames, readAsk } from '../modules/business-access/setting.mjs';

test('an owner lets the Business ask and not enter with their own Cloudflare login, later deploys keep it, and only they end it', async t => {
  const f = await claimedInstallerFixture(t), {state} = f.provider;
  delete process.env.RER_BUSINESS_GRANT;
  const given = {...Object.fromEntries(linkNames.map(name => [name, process.env[name]])),
    RER_OWNER_CLAIM_PUBLIC_KEYS:'{"k1":{"kty":"EC"}}', RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:f.issuer,subject:f.installationId,audience:f.origin,email:'owner@workspace.example',keys:{k1:{kty:'EC'}}})};
  const lines = on => { for (const name of linkNames) if (on) process.env[name] = given[name]; else delete process.env[name]; };
  const text = name => state.settings.bindings.find(row => row.name === name)?.text, linked = () => linkNames.filter(name => text(name));
  let known = null;
  const answer = globalThis.fetch;
  t.mock.method(globalThis,'fetch',async (input, init) => new URL(input).pathname === '/.well-known/oauth-protected-resource'
    ? known ? Response.json(known) : new Response(null,{status:404}) : answer(input, init));
  const says = async (...flags) => {
    const said = [], mocks = [process.stdout,process.stderr].map(stream => t.mock.method(stream,'write',chunk => { said.push(String(chunk)); return true; }));
    try { return {code:await f.run(...flags), said:said.join('')}; } finally { for (const mocked of mocks) mocked.mock.restore(); }
  };
  lines(true);
  f.update();
  assert.equal((await says()).code,0);
  assert.deepEqual(linked(),[...linkNames]);

  // Nothing changes before the owner is sure to get in, on a version that knows the setting.
  const before = state.writes.length;
  const refuses = async (flags, why) => { const {code, said} = await says(...flags); assert.equal(code,4,said); assert.match(said,why); assert.equal(state.writes.length,before); };
  await refuses(['--business','ask'],/does not know this setting/);
  known = {rer_business_access:'enter'};
  await refuses(['--business','ask'],/could not sign in/);
  const db = state.databases[0].db;
  db.exec('CREATE VIEW rer_owner_passwords AS SELECT id AS operator_id FROM oa_operators');

  const code = () => state.content.get(state.version.id).files.map(({path,bytes}) => [path,Buffer.from(bytes).toString('base64')]), running = code();
  const on = await says('--business','ask');
  assert.equal(on.code,0,on.said);
  assert.deepEqual(code(),running);
  const ask = readAsk(text('RER_BUSINESS_ASK'));
  assert.deepEqual([linked(),text('RER_AGENT_INSTALLER_KEYS'),ask.mode,ask.link],[[],undefined,'ask',given]);

  // A later deploy keeps it, whether it is given the pairing or not; --pair and another Business's lines do not get past it.
  for (const withLines of [true,false]) {
    lines(withLines);
    f.update();
    assert.equal((await says()).code,0);
    assert.deepEqual([linked(),readAsk(text('RER_BUSINESS_ASK'))],[[],ask]);
  }
  assert.ok(linkNames.every(name => !(name in process.env)));
  lines(true);
  const held = state.writes.length, pair = await says('--pair');
  assert.equal(pair.code,4); assert.match(pair.said,/--business enter/);
  process.env.RER_OWNER_CLAIM_INSTALLATION_ID = 'another-installation';
  f.update();
  assert.notEqual((await says()).code,0);
  assert.equal(state.writes.length,held);

  // The owner changes it by its name. The link comes back as it was.
  lines(false);
  assert.equal((await says('--business','ask-with-words')).code,0);
  assert.deepEqual([readAsk(text('RER_BUSINESS_ASK')).mode,readAsk(text('RER_BUSINESS_ASK')).since],['ask-with-words',ask.since]);
  assert.equal((await says('--business','enter')).code,0);
  assert.deepEqual([Object.fromEntries(linkNames.map(name => [name,text(name)])),text('RER_BUSINESS_ASK')],[given,undefined]);
  assert.deepEqual(Object.fromEntries(Object.entries(await savedSecrets(f.root,'production')).filter(([name]) => linkNames.includes(name))),given);
  f.update();
  assert.equal((await says()).code,0);
  assert.deepEqual(linked(),[...linkNames]);
});
