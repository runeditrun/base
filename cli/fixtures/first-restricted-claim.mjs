import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createAuthHandler, createOperatorAuth } from '../../modules/operator-auth/index.mjs';
import { main as owner } from '../../modules/deploy-kit/owner-cli.mjs';
import { deployProviderFixture } from './deploy-provider.mjs';
import { productionSender } from './production-sender.mjs';
import { runtime } from '../../modules/operator-auth/tests/runtime.mjs';

// The fake provider owns the upload. Bootstrap and sign-out go through the
// real operator-auth routes, with preflight reading that same local D1.
export async function checkFirstRestrictedClaim(t) {
 for (const interruption of ['route readback','version readback','lost upload response','inconsistent upload response','unanswered token renewal']) {
  await t.test(interruption, child => interruptedClaim(child,interruption));
 }
}

async function interruptedClaim(t, interruption) {
 const mailbox = 'owner@workspace.example', other = 'support@workspace.example';
 const grant = {name:'EMAIL',allowed_sender_addresses:[productionSender],allowed_destination_addresses:[mailbox,other]};
 const f = await deployProviderFixture(t,{r2:[],d1:[{binding:'DB'}],secrets:[...['OWNER_EMAIL','SETUP_TOKEN'].map(binding => ({binding,environment:binding})),{binding:'MAIL_PROVIDER',environment:'MAIL_PROVIDER',optional:true}]});
 const file = name => join(f.root,name);
 const adapter = await readFile(file('adapter.mjs'),'utf8');
 await writeFile(file('adapter.mjs'),adapter.replace('hooks:{}', "setup:{manifestFile:'setup.json'},hooks:{owner:{path:'/auth/bootstrap'}},mailOffSignIn:'rer signin'"));
 await writeFile(file('setup.json'),JSON.stringify({schema:1,title:'Fixture',groups:[],fields:[
  {name:'OWNER_EMAIL',label:'Owner',kind:'email',required:true,prefill:'account-email'},
  {name:'SETUP_TOKEN',label:'Setup token',kind:'secret',required:true,generate:'hex',ownerVisible:true}
 ],steps:[{type:'owner-claim',mode:'setup-token',emailField:'OWNER_EMAIL',tokenField:'SETUP_TOKEN'}]}));
 execFileSync('git',['add','setup.json','adapter.mjs'],{cwd:f.root});
 execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.test','-c','commit.gpgsign=false','commit','-qm','Declare bootstrap'],{cwd:f.root});
 process.env.OWNER_EMAIL = mailbox;
 delete process.env.SETUP_TOKEN; // Use the setup manifest's generated, one-time token.
 await writeFile(file('deploy.env'),`MAIL_PROVIDER=cloudflare\nMAIL_FROM=${productionSender}\nMAIL_SEND_EMAIL=${JSON.stringify([grant])}\n`,{mode:0o600});
 // Both supported ways to leave the restricted grant: any destination, or mail turned off.
 const {allowed_destination_addresses:_,...unrestricted} = grant;
 const mailChanges = {'mail-any.env':`MAIL_PROVIDER=cloudflare\nMAIL_FROM=${productionSender}\nMAIL_SEND_EMAIL=${JSON.stringify([unrestricted])}\n`,'mail-off.env':'MAIL_PROVIDER=none\n'};
 for (const [name,text] of Object.entries(mailChanges)) await writeFile(file(name),text,{mode:0o600});
 if (interruption === 'route readback') f.provider.fail('GET',/\/workers\/scripts\/[^/]+\/subdomain$/,{status:403});
 else if (interruption === 'lost upload response') f.provider.fail('PUT',/\/workers\/scripts\/[^/]+$/,{afterApply:true,status:503});
 else {
  f.provider.fail('GET',/\/versions\/[^/]+$/,{status:403});
  if (interruption === 'inconsistent upload response') {
   globalThis.fetch.mock.mockImplementation(async (input,init) => {
    const response = await f.provider.fetch(input,init);
    if (init?.method !== 'PUT' || !new URL(input).searchParams.has('bindings_inherit')) return response;
    const body = await response.json();
    body.result.deployment_id = randomUUID();
    return Response.json(body);
   });
  }
 }
 assert.equal(await f.run('--env-file','deploy.env'),1);
 const record = async () => JSON.parse(await readFile(file('.rer/deploy/production.json')));
 const pending = (await record()).pendingUpload;
 const {state} = f.provider;
 const acknowledged = pending.firstClaim.uploadVersionId;
 if (interruption === 'route readback') assert.equal(pending.provider.versionId,state.version.id);
 else assert.equal(pending.provider,undefined);
 if (interruption === 'lost upload response') assert.equal(acknowledged,undefined);
 else if (interruption === 'inconsistent upload response') assert.ok(acknowledged && acknowledged !== state.version.id);
 else assert.equal(acknowledged,state.version.id);
 const value = name => state.secrets.find(row => row.name === name).value;
 const origin = 'https://fixture-production.fixture-account.workers.dev';
 const app = await runtime({origin,OWNER_EMAIL:value('OWNER_EMAIL'),SETUP_TOKEN:value('SETUP_TOKEN')});
 t.after(() => app.close());
 const db = await app.db;
 let claims = 0, issuer;
 globalThis.fetch.mock.mockImplementation(async (input,init = {}) => {
  const url = new URL(input);
  if (issuer && url.origin === origin && url.pathname === '/auth/dependencies/status') return Response.json({links:[{interface:'oidc-provider@1',issuer,linked:true,signInEnabled:true}]});
  if (url.pathname.endsWith('/d1/database/'+state.databases[0].uuid+'/query')) {
   const {sql} = JSON.parse(init.body);
   if (sql.includes('oa_bootstrap') || sql.includes('oa_operators')) {
    const answer = await db.prepare(sql).all();
    return Response.json({success:true,errors:[],result:[answer]});
   }
  }
  if (url.origin === origin && ['/auth/bootstrap','/auth/signout'].includes(url.pathname)) {
   if (url.pathname === '/auth/bootstrap' && ++claims === 1) return new Response(null,{status:503});
   const config = {...app.config, OWNER_EMAIL:value('OWNER_EMAIL'), SETUP_TOKEN:value('SETUP_TOKEN')};
   return createAuthHandler(createOperatorAuth({db,config,clientIp:() => '192.0.2.1'}))(new Request(input,init));
  }
  return f.provider.fetch(input,init);
 });
 const uploads = () => state.writes.filter(row => row.method === 'PUT' && row.path === '/workers/scripts/fixture-production').length;
 const firstUploads = uploads(), writes = state.writes.length;
 assert.equal(firstUploads,1);
 // A mail choice is no evidence of who owns the retained D1. While the claim is unresolved,
 // neither change reaches a provider write or the bootstrap route, and the record keeps its proof.
 // An upload whose own answer never identified it is refused on its identity (1) before mail is read.
 const code = acknowledged === state.version.id ? 4 : 1;
 const refusesMailChange = async () => {
  const kept = ({receipt,pendingUpload}) => ({receipt,proof:pendingUpload?.firstClaim,fingerprint:pendingUpload?.fingerprint});
  const before = kept(await record()), sent = state.writes.length, asked = claims;
  for (const name of Object.keys(mailChanges)) assert.equal(await f.run('--env-file',name),code,name);
  assert.equal(state.writes.length,sent);
  assert.equal(claims,asked);
  assert.deepEqual(kept(await record()),before);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM oa_operators').first()).n,0);
 };
 await refusesMailChange();
 if (acknowledged !== state.version.id) {
  delete process.env.OWNER_EMAIL;
  assert.notEqual(await f.run(),0);
  assert.equal(claims,0);
  assert.equal(state.writes.length,writes);
  assert.equal((await record()).receipt,null);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM oa_operators').first()).n,0);
  assert.deepEqual(await app.mails(),[]);
  return;
 }
 process.env.OWNER_EMAIL = other;
 assert.notEqual(await f.run(),0);
 assert.equal(state.writes.length,writes);
 delete process.env.OWNER_EMAIL;
 assert.notEqual(await f.run(),0); // The separate bootstrap exchange was interrupted after receipt.
 assert.equal(claims,1);
 const interrupted = await record();
 assert.equal(interrupted.receipt.fingerprint,pending.fingerprint);
 assert.deepEqual(interrupted.receipt.firstClaim.provider,interrupted.receipt.provider);
 assert.equal(uploads(),firstUploads);
 // The proof is intact on the serving version: the original settings still finish it below.
 await refusesMailChange();
 if (interruption === 'unanswered token renewal') {
  // The run above renewed the token with an answered PUT, so its proof moved. This
  // renewal's answer is lost: its version is recorded, the proof stays behind, and
  // neither this run nor a later one sends a claim.
  const proven = interrupted.receipt.firstClaim.provider;
  f.provider.fail('PUT',/\/workers\/scripts\/[^/]+\/secrets$/,{afterApply:true});
  assert.equal(await f.run(),4);
  const stranded = await record();
  assert.equal(stranded.receipt.provider.versionId,state.version.id);
  assert.notEqual(state.version.id,proven.versionId);
  assert.deepEqual(stranded.receipt.firstClaim.provider,proven);
  assert.equal(stranded.pendingSecret,undefined);
  const settled = state.writes.length;
  assert.equal(await f.run(),4);
  assert.equal(state.writes.length,settled);
  assert.deepEqual((await record()).receipt,stranded.receipt);
  // The proof left behind stays in the record: a mail change does not replace it.
  await refusesMailChange();
  // A deploy that linked SSO admits without owner mail may still replace the receipt. The proof
  // stays on the version that proved it, so the step before every hosted claim refuses.
  issuer = 'https://sso.workspace.example';
  state.databases[0].db.exec("CREATE TABLE rer_dependency_link(interface TEXT PRIMARY KEY, issuer TEXT, needs_relink INTEGER)");
  state.databases[0].db.prepare("INSERT INTO rer_dependency_link VALUES('oidc-provider@1',?,0)").run(issuer);
  const kit = (verb,options) => owner([verb,'--environment','production','--declaration','deploy.json'],{...process.env,MAIL_PROVIDER:'none'},{cwd:f.root,notice() {},...options});
  await kit('deploy',{ssoIssuer:issuer,ownerEmailField:'OWNER_EMAIL',ownerTokenField:'SETUP_TOKEN'});
  const replaced = await record();
  assert.equal(uploads(),firstUploads + 1);
  assert.equal(replaced.receipt.provider.versionId,state.version.id);
  assert.notEqual(replaced.receipt.fingerprint,stranded.receipt.fingerprint);
  assert.deepEqual(replaced.receipt.firstClaim,stranded.receipt.firstClaim);
  await assert.rejects(kit('inspect'),{firstClaim:'unverified'});
  issuer = undefined;
  const afterReplacement = state.writes.length;
  assert.equal(await f.run(),4);
  assert.equal(state.writes.length,afterReplacement);
  assert.deepEqual((await record()).receipt.firstClaim,stranded.receipt.firstClaim);
  assert.equal(claims,1);
  assert.equal((await record()).ownerClaim,undefined);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM oa_operators').first()).n,0);
  assert.deepEqual(await app.mails(),[]);
  return;
 }
 assert.equal(await f.run(),0);
 assert.equal(claims,2);
 const finished = await record();
 assert.equal(finished.ownerClaim.outcome,'claimed');
 assert.equal(finished.receipt.firstClaim,undefined);
 assert.ok(!state.secrets.some(row => row.name === 'SETUP_TOKEN'));
 assert.equal((await db.prepare("SELECT email FROM oa_operators WHERE role='owner'").first()).email,mailbox);
 assert.equal((await db.prepare('SELECT count(*) AS n FROM oa_sessions WHERE revoked_at IS NULL').first()).n,0);
 assert.deepEqual(await app.mails(),[]);
}
