import assert from 'node:assert/strict';
import test from 'node:test';
import { createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { agentGrantCommand } from './agent-grant.mjs';
import { savedSecrets, saveSecrets } from './deploy-secrets.mjs';
import { issueInstallerGrant, installerPrincipal } from '../modules/agent-door/installer-grants.ts';
import { operatorAuthPeople } from '../modules/agent-door/operator-people.ts';
import { cloudflareDoor } from './fixtures/deploy-provider.mjs';
import { claimedInstallerFixture } from './fixtures/installer-deploy.mjs';
import { pairedBindings } from '../modules/deploy-kit/pairing-inputs.mjs';

test('a paired tool updates on the company’s own Cloudflare login, and its Business takes over the same signing key and keeps it across a re-Connect', async t => {
  const f = await claimedInstallerFixture(t);
  assert.equal((await f.read()).installerKey,undefined);
  // A grant the Business does not confirm for this tool is refused, and never falls back to the login it runs with.
  // The refusal names its cause and the way on.
  const before = f.provider.state.writes.length;
  const refuses = async (change,wanted) => {
    const held = {...f.access}, said = [];
    Object.assign(f.access,change);
    const mocks = [process.stdout,process.stderr].map(stream => t.mock.method(stream,'write',chunk => { said.push(String(chunk)); return true; }));
    let code;
    try { code = await f.run(); } finally { for (const mocked of mocks) mocked.mock.restore(); }
    assert.notEqual(code,0);
    assert.match(said.join(''),wanted);
    Object.assign(f.access,held);
  };
  await refuses({business:'another-business'},/installer-other-business.*does not belong to biz_fixture.*own Business/s);
  await refuses({available:false},/HTTP 503.*Nothing was built or uploaded/s);
  await refuses({executor:'another-manager'},/installer-grant-other-computer.*Ask the Business for a deploy grant/s);
  await refuses({stopped:true},/installer-business-stopped.*Ask the owner to start it again/s);
  assert.equal(f.provider.state.writes.length,before);
  assert.equal((await f.read()).installerKey,undefined);

  // The company's own Cloudflare login needs no grant.
  delete process.env.RER_BUSINESS_GRANT;
  f.provider.fail('PUT',/^\/workers\/scripts\/fixture-production$/,{afterApply:true,status:503,unreadable:true});
  assert.notEqual(await f.run(),0);
  let file = await f.keyFile();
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
  f.update();
  assert.equal(await f.run(),0);
  assert.equal(await f.keyFile(),file);
  await proveKey();

  // Under its grant the same Business takes that key over.
  process.env.RER_BUSINESS_GRANT = 'fixture-deploy';
  assert.equal(await f.run(),0);
  file = await f.keyFile();
  assert.equal((await f.read()).installerKey.kid,kid);
  await proveKey();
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
  // The owner ends that trust by deleting its settings in Cloudflare. rer's own saved settings still hold it.
  {
    const trust = pairedBindings.filter(name => process.env[name]), given = Object.fromEntries(trust.map(name => [name,process.env[name]])), saved = await savedSecrets(f.root,'production');
    const {state} = f.provider, held = () => state.settings.bindings.map(row => row.name).filter(name => [...pairedBindings,'RER_AGENT_INSTALLER_KEYS'].includes(name));
    for (const name of trust) delete process.env[name];
    assert.ok(trust.every(name => saved[name]));
    const kept = await readFile(f.statePath);
    const refused = async (pattern,record = kept) => {
      const said = [], stdout = t.mock.method(process.stdout,'write',text => { said.push(text); return true; }), before = state.writes.length;
      try { assert.equal(await f.run(),1); } finally { stdout.mock.restore(); }
      const {message} = said.join('').trim().split('\n').map(JSON.parse).find(event => event.event === 'error');
      if (record === kept) assert.match(message,/owned-resource-replaced/);
      assert.match(message,pattern);
      assert.equal(state.writes.length,before); assert.deepEqual(await readFile(f.statePath),record);
    };
    // An interrupted put-back holds a deploy: the refusal is the command that finishes it, never a removal.
    const unfinished = {...JSON.parse(kept),pendingPutBack:{versionId:state.version.id,consumers:[],activating:true}};
    await writeFile(f.statePath,JSON.stringify(unfinished));
    await refused(new RegExp(`^(?![^]*--remove)[^]*First run [^\\n]* --put-back ${state.version.id}: `),Buffer.from(JSON.stringify(unfinished)));
    await writeFile(f.statePath,kept);
    // Part of it gone ends nothing: the refusal names what is left and the command that finishes.
    await f.provider.deleteVariables('RER_OWNER_CLAIM_ISSUER');
    await refused(/Only part of the Business trust[^]*RER_OWNER_CLAIM_INSTALLATION_ID, RER_OWNER_CLAIM_APP_ORIGIN are still set[^]*then run [^\n]*rer\S* deploy --environment production/);
    // All of it gone but something else changed too, even a secret replaced on the way, is still another Worker.
    const {settings,version,versions,deployments,secrets} = state;
    const restore = () => Object.assign(state,{settings:structuredClone(settings),version:structuredClone(version),versions:structuredClone(versions),deployments:structuredClone(deployments),secrets:structuredClone(secrets)});
    const other = /For a settings-only change/;
    restore(); await f.provider.deleteVariables(...trust,'MAIL_PROVIDER'); await refused(other);
    restore(); await f.provider.deleteVariables(...trust); state.version.resources.script_runtime.compatibility_date = '2026-09-09'; await refused(other);
    restore(); await f.provider.deleteVariables(...trust); state.version.annotations = {'workers/triggered_by':'version_upload'}; await refused(other);
    restore(); await f.provider.fetch(`https://api.cloudflare.com/client/v4/accounts/${f.provider.accountId}/workers/scripts/fixture-production/secrets`,
      {method:'PUT',headers:{Authorization:`Bearer ${f.provider.token}`},body:JSON.stringify({name:'OWNER_EMAIL',text:'someone@else.example',type:'secret_text'})});
    await f.provider.deleteVariables(...trust); await refused(other);
    // Nothing else changed: the tool updates as an unpaired one, without the Business's key, and stays so.
    restore(); await f.provider.deleteVariables(...trust);
    for (const release of [1,2]) {
      f.update();
      assert.equal(await f.run(),0,`release ${release}`);
      assert.deepEqual(held(),[]);
      assert.equal((await f.read()).installerKey,undefined);
    }
    // Trust given to a deploy pairs it again, and the Business gets its key back at the next one.
    const pairAgain = async () => {
      await f.pair('biz_fixture','exe_reconnected');
      Object.assign(process.env,given);
      f.update();
      assert.equal(await f.run(),0);
      assert.deepEqual(held().sort(),[...trust].sort());
      assert.equal((await f.read()).unpaired,undefined);
      f.update();
      assert.equal(await f.run(),0);
      assert.equal((await f.read()).installerKey.kid,kid);
      await proveKey();
    };
    await pairAgain();
    // With part of it gone, --unpair takes off the rest, and a later deploy brings none of it back.
    for (const name of trust) delete process.env[name];
    await f.provider.deleteVariables('RER_OWNER_CLAIM_ISSUER');
    // An owner who could not sign in afterwards is not locked out: nothing changes, and the refusal says the way on.
    const signins = (from,to) => state.databases[0].db.exec(`ALTER TABLE ${from} RENAME TO ${to}`);
    signins('oa_owner_signins','held_signins');
    {
      const said = [], stdout = t.mock.method(process.stdout,'write',text => { said.push(text); return true; }), record = await readFile(f.statePath), before = state.writes.length;
      try { assert.equal(await f.run('--unpair'),4); } finally { stdout.mock.restore(); }
      assert.match(said.join(''),/Nothing was changed: --unpair first makes sure that you can sign in[^]*delete RER_OWNER_CLAIM_ISSUER, [^]* in Cloudflare/);
      assert.equal(state.writes.length,before); assert.deepEqual(await readFile(f.statePath),record);
    }
    signins('held_signins','oa_owner_signins');
    // One new version of the running code, though the checkout holds a newer release: nothing is built or migrated.
    f.update();
    const code = () => state.content.get(state.version.id).files.map(({path,bytes}) => [path,Buffer.from(bytes).toString('base64')]), running = code(), from = state.writes.length;
    assert.equal(await f.run('--unpair'),0);
    assert.deepEqual(code(),running);
    assert.deepEqual(state.writes.slice(from).map(({method,path}) => `${method} ${path.split('?')[0].split('/').at(-1)}`),['POST versions','POST deployments']);
    assert.deepEqual(held(),[]);
    f.update();
    assert.equal(await f.run(),0);
    assert.deepEqual(held(),[]);
    await pairAgain();
  }
  // The owner moves the tool to another Business: what the first one left in it ends, and only by the owner's word.
  const db = f.db(), row = sql => db.prepare(sql).first(), first = {iss:f.issuer, sub:f.installationId, business:'biz_fixture'};
  await db.prepare('INSERT INTO bs_settings(singleton,rev,document,owner_id) VALUES(1,7,?,?) ON CONFLICT(singleton) DO UPDATE SET rev=excluded.rev,document=excluded.document,owner_id=excluded.owner_id').bind(JSON.stringify(first),'person_first').run();
  await db.prepare('INSERT INTO agent_door_state(id,envelope) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET envelope=excluded.envelope').bind(JSON.stringify(first)).run();
  await db.prepare(`INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval)
    VALUES('lasting','biz_fixture',?,'person_first','owner','fixture.letters','fixture','[]','2026-01-01','approval')`).bind(f.installationId).run();
  await db.prepare(`INSERT INTO agent_door_installer_grants(id,token_hash,request_jti,kid,agent,agent_name,job,scopes,sponsor,issued_at,expires_at)
    VALUES('own','own','own','1','own:own','My agent','work','[]','owner',1,2)`).run();
  const pairing = (installationId, email = 'owner@workspace.example') => Object.assign(process.env,{RER_OWNER_CLAIM_INSTALLATION_ID:installationId, RER_OWNER_CLAIM_PUBLIC_KEYS:'{"k1":{"kty":"EC"}}',
    RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:f.issuer,subject:installationId,audience:f.origin,email,keys:{k1:{kty:'EC'}}})});
  const held = async () => [f.provider.state.version.id, await row('SELECT * FROM bs_settings'), await row('SELECT envelope FROM agent_door_state')];
  const paired = await held(), agree = ['--pair','--end-business',f.installationId];
  pairing('second-installation');
  const refused = async (...flags) => {
    const lines = [], write = t.mock.method(process.stdout,'write',text => { lines.push(String(text)); return true; });
    try { assert.equal(await f.run(...flags),4); } finally { write.mock.restore(); }
    const {message} = lines.join('').trim().split('\n').map(line => JSON.parse(line)).find(({event}) => event === 'error');
    const [says, ends, stays, next] = message.split('\n');
    assert.match(next,/: .* deploy --environment production .*--pair --end-business fixture-installation$/);
    return {found:[says,ends.replace(/^If (you agree|the owner agrees), /,''),stays], next};
  };
  // An agent on access a Business gave learns what the owner would, and whatever it names as agreed ends nothing.
  const asked = await refused('--pair');
  assert.deepEqual(await refused(...agree),asked,'access a Business gave cannot end a pairing');
  assert.match(asked.next,/the owner runs this command with their own Cloudflare access/);
  assert.match(asked.found[0],/biz_fixture \(installation fixture-installation\).*This run changed nothing/);
  assert.match(asked.found[1],/1 lasting yes, /);
  assert.deepEqual(await held(),paired);
  delete process.env.RER_BUSINESS_GRANT;
  assert.deepEqual((await refused('--pair')).found,asked.found,'the owner is asked first');
  pairing('second-installation','somebody@else.example');
  assert.equal(await f.run(...agree),4,'another person’s Business');
  assert.deepEqual(await held(),paired);
  await checkGrant();
  pairing('second-installation');
  // Broken off after the new version is live: the same command finishes it.
  f.provider.fail('POST',/\/d1\/database\/[^/]+\/query$/,{sql:/UPDATE bs_settings SET rev=0/,status:503});
  assert.equal(await f.run(...agree),4);
  assert.equal(await f.run(...agree),0);
  const moved = await held();
  assert.deepEqual([moved[1].rev,moved[1].document,moved[1].owner_id,moved[2].envelope],[0,null,null,null]);
  assert.equal((await row("SELECT revoked_by FROM agent_door_standing_approvals WHERE id='lasting'")).revoked_by,'rer deploy');
  assert.equal((await f.read()).installerKey,undefined);
  assert.ok(!f.provider.state.version.resources.bindings.some(({name}) => name === 'RER_AGENT_INSTALLER_KEYS'));
  assert.deepEqual((await db.prepare('SELECT id,revoked_by FROM agent_door_installer_grants ORDER BY id').all()).results.map(item => [item.id === id,item.revoked_by]).sort(),[[false,null],[true,'rer deploy']]);
  // Again changes nothing, and the first Business's own lines, with the owner's earlier word, do not take the tool back.
  assert.equal(await f.run('--pair'),0);
  pairing(f.installationId);
  assert.equal(await f.run(...agree),4);
  assert.deepEqual(await held(),moved);
  // Unpairing asks nothing of a Business: it ends the pairing and the Business's signing key with it.
  for (const name of Object.keys(process.env)) if (name.startsWith('RER_OWNER_CLAIM_') || name === 'RER_BUSINESS_TRUST') delete process.env[name];
  // The rules it stored for agents end too, so the tool's own apply at once: also in a tool that is already unpaired.
  for (const seq of [1,2]) {
    await db.prepare(`UPDATE agent_door_state SET envelope=?,local_document='{"own":"rules"}',local_paused=1`).bind(JSON.stringify({...first,seq})).run();
    assert.equal(await f.run('--unpair'),0);
    assert.deepEqual({...await row('SELECT envelope,local_document,local_paused FROM agent_door_state')},{envelope:null,local_document:'{"own":"rules"}',local_paused:1});
  }
  assert.equal((await f.read()).installerKey,undefined);
  assert.ok(!f.provider.state.version.resources.bindings.some(row => ['RER_AGENT_INSTALLER_KEYS','RER_OWNER_CLAIM_INSTALLATION_ID'].includes(row.name)));
  f.update();
  assert.equal(await f.run(),0);

  // Removing it keeps the owner's records: a database that cannot be copied whole, or a file no copy holds, stops
  // removal before anything is deleted.
  const {state} = f.provider, [bucket] = state.buckets, live = state.databases[0].db;
  const rows = db => ['oa_operators','oa_bootstrap','agent_door_installer_grants'].map(table => db.prepare(`SELECT * FROM ${table}`).all());
  const records = rows(live), copies = async () => (await readdir(join(f.root,'exports'))).filter(name => name.endsWith('.sql'));
  assert.ok(records.every(held => held.length));
  await symlink(fileURLToPath(new URL('../default-seed/node_modules',import.meta.url)),join(f.root,'node_modules'),'dir');
  const door = await cloudflareDoor(t,f.provider);
  const output = [];
  for (const stream of [process.stdout,process.stderr]) t.mock.method(stream,'write',chunk => { output.push(String(chunk)); return true; });
  const remove = async (...flags) => { output.length = 0; const code = await f.run('--remove',...flags); return {code,text:output.join('')}; };
  const wrote = state.writes.length;
  const stops = async wanted => {
    const {code,text} = await remove();
    assert.equal(code,4,text);
    assert.match(text,/Nothing was deleted\. --remove would lose what no copy holds/);
    assert.match(text,wanted);
    assert.match(text,/--remove --yes/);
    assert.equal(state.writes.length,wrote);
  };
  door.refuse = true;
  await stops(/Database fixture-production-db: it could not be copied: .*overloaded[^]*npx wrangler d1 export fixture-production-db --remote --output/);
  Object.assign(door,{refuse:false,cut:true});
  await stops(/Database fixture-production-db: it could not be copied: the copy is not whole: table oa_operators has 0 rows/);
  assert.deepEqual(await copies(),[]);
  door.cut = false;
  state.objects.set(bucket.name,new Map([['invoice.pdf','file']]));
  await stops(new RegExp(`Bucket ${bucket.name}: 1 file\\.[^]*npx wrangler r2 object get ${bucket.name}/KEY --remote`));
  state.objects.get(bucket.name).clear();
  const secret = randomBytes(32).toString('hex');
  await saveSecrets(f.root,'production',{SESSION_SECRET:secret});
  const removed = await remove();
  assert.equal(removed.code,0,removed.text);
  assert.deepEqual([state.databases,state.buckets,state.version],[[],[],null]);
  assert.doesNotMatch(removed.text,/private-download/);
  const saved = join('exports',(await copies()).at(-1));
  assert.ok(removed.text.includes(`npx wrangler d1 execute DB --local --persist-to ${saved.replace(/\.sql$/,'')} --file ${saved}`));
  assert.equal((await stat(join(f.root,saved))).mode & 0o777,0o600);
  execFileSync('git',['check-ignore','-q',saved],{cwd:f.root});
  const copy = new DatabaseSync(':memory:',{enableForeignKeyConstraints:false});
  copy.exec(await readFile(join(f.root,saved),'utf8'));
  assert.deepEqual(rows(copy),records);
  copy.close();
  // Removal keeps the secrets a saved copy of the data needs, says where, and never prints them.
  const [kept] = removed.text.match(/\.rer\/deploy\/production\.removed-[\w-]+\.secrets\.env/);
  assert.equal(await readFile(join(f.root,kept),'utf8'),`SESSION_SECRET=${secret}\n`);
  assert.equal((await stat(join(f.root,kept))).mode & 0o777,0o600);
  assert.ok(!removed.text.includes(secret));
  assert.deepEqual(await savedSecrets(f.root,'production'),{},'a later deploy starts with new secrets');
});
