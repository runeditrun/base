// The same release deploy used by the manager, with only the external Business,
// provider and hosted bootstrap transports replaced by local recorders.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credentialHandle, saveState } from '../business/state.mjs';
import { createCredentialStore } from '../business/keychain.mjs';
import { createOperatorAuth, createAuthHandler } from '../../modules/operator-auth/index.mjs';
import { database } from '../../modules/operator-auth/identity/oidc/tests/runtime.mjs';
import { deployProviderFixture } from './deploy-provider.mjs';

/** `arrange` changes the company before its first deploy: a test of one without a grant removes it there. */
export async function claimedInstallerFixture(t, job = 'support-drafts', { arrange } = {}) {
  const issuer = 'https://business.example.test';
  const origin = 'https://fixture-production.fixture-account.workers.dev';
  const installationId = 'fixture-installation';
  const manager = {origin:issuer, businessId:'biz_fixture', executorId:'exe_fixture', credentialVersion:2};
  const binding = 'RER_AGENT_INSTALLER_KEYS';
  const declaration = {vars:{MAIL_PROVIDER:'none'}, r2:[{binding:'FILES'}], d1:[{binding:'DB'}], secrets:['OWNER_EMAIL','SETUP_TOKEN'].map(name => ({binding:name, environment:name}))};
  const f = await deployProviderFixture(t, declaration);
  const {root, provider} = f;
  const statePath = join(root,'.rer','deploy','production.json');
  const read = async () => JSON.parse(await readFile(statePath,'utf8'));
  const git = (...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.test','-c','commit.gpgsign=false',...args],{cwd:root,stdio:'pipe'});
  const adapter = await readFile(join(root,'adapter.mjs'),'utf8');
  await writeFile(join(root,'adapter.mjs'), adapter.replace('hooks:{}', "setup:{manifestFile:'setup.json'},hooks:{owner:{}},mailOffSignIn:'rer signin'"));
  await writeFile(join(root,'setup.json'),JSON.stringify({schema:1,title:'Fixture',groups:[],fields:[
    {name:'OWNER_EMAIL',label:'Owner',kind:'email',required:true,prefill:'account-email'},
    {name:'SETUP_TOKEN',label:'Setup token',kind:'secret',required:true,generate:'hex',ownerVisible:true}
  ],steps:[{type:'owner-claim',mode:'setup-token',emailField:'OWNER_EMAIL',tokenField:'SETUP_TOKEN'}]}));
  for (const [schema, name] of [
    ['operator-auth/accounts/schema/operator-auth.sql','0001_accounts.sql'], ['agent-door/schema/agent-door.sql','0002_agent_door.sql'],
    ['business-settings/schema/0001_business_settings.sql','0003_business_settings.sql'], ['business-settings/schema/0002_business_people.sql','0004_business_people.sql'],
    ['operator-auth/accounts/schema/owner-signin.sql','0005_owner_signin.sql'],
  ]) await copyFile(new URL('../../modules/'+schema,import.meta.url), join(root,'migrations/core',name));
  git('add','setup.json','adapter.mjs','migrations'); git('commit','-qm','Declare owner bootstrap');
  const privateHome = await mkdtemp(join(tmpdir(),'installer-manager-'));
  t.after(() => rm(privateHome,{recursive:true,force:true}));
  Object.assign(process.env,{OWNER_EMAIL:'owner@workspace.example', RER_BUSINESS_GRANT:'fixture-deploy',
    RER_BUSINESS_STATE_DIR:join(privateHome,'state'), RER_BUSINESS_CREDENTIAL_DIR:join(privateHome,'credentials'),
    RER_OWNER_CLAIM_ISSUER:issuer, RER_OWNER_CLAIM_INSTALLATION_ID:installationId, RER_OWNER_CLAIM_APP_ORIGIN:origin});
  const device = randomBytes(32).toString('hex');
  await saveState(manager);
  await createCredentialStore().set(credentialHandle(issuer,manager.businessId),device);
  const access = {stopped:false, business:manager.businessId, executor:manager.executorId, available:true, granted:true, asked:[]};
  // Connect this computer as an executor of a Business, which the issuer then names as the installation's Business.
  const pair = async (business, executor) => {
    await saveState({...manager, businessId:business, executorId:executor});
    await createCredentialStore().set(credentialHandle(issuer,business),device);
    Object.assign(access,{business, executor});
  };
  let claims = 0, asked = 0;
  const sessionSecret = randomBytes(32).toString('hex');
  const db = () => database(provider.state.databases[0].db);
  globalThis.fetch.mock.mockImplementation(async (input,init = {}) => {
    const url = new URL(input);
    if (url.origin === origin && url.pathname === '/auth/bootstrap') {
      assert.equal(++claims,1,'an upgrade must keep the existing owner');
      const auth = createOperatorAuth({db:db(), clientIp:() => '192.0.2.1', config:{origin, OWNER_EMAIL:process.env.OWNER_EMAIL, SESSION_SECRET:sessionSecret,
        SETUP_TOKEN:provider.state.secrets.find(row => row.name === 'SETUP_TOKEN')?.value}});
      return createAuthHandler(auth)(new Request(url,init));
    }
    // The first deploy's new address answers once, then not yet from another edge.
    if (url.origin === origin && url.pathname === '/health' && ++asked === 2) throw new TypeError('fetch failed');
    if (url.origin !== issuer) return provider.fetch(input,init);
    if (!access.available) return new Response(null,{status:503});
    if (url.pathname === '/api/business/executors/token') {
      assert.ok(init.headers.authorization === 'Bearer '+device);
      return Response.json({access_token:'bz_task_fixture',token_type:'Bearer',audience:issuer+'/api/business/mcp',task_id:null,expires_in:300,expires_at:new Date(Date.now()+300000).toISOString()});
    }
    assert.equal(url.pathname,'/api/business/mcp');
    assert.ok(init.headers.authorization === 'Bearer bz_task_fixture');
    const body = JSON.parse(init.body);
    const rpc = result => Response.json({jsonrpc:'2.0',id:body.id,result});
    if (body.method === 'initialize') return rpc({protocolVersion:'2025-11-25'});
    if (body.method === 'notifications/initialized') return new Response(null,{status:202});
    const {name,arguments:args} = body.params;
    access.asked.push(name);
    if (name === 'installation.status') {
      await access.onStatus?.();
      assert.equal(args.installation_id,installationId);
      return rpc({structuredContent:{installation:{id:installationId,business_id:access.business,state:{lifecycle:'active',
        selfHost:{origin,releaseId:'fixture-release',verifiedAt: claims ? new Date().toISOString() : null}}}}});
    }
    assert.equal(name,'read_handover');
    return rpc({structuredContent:{stopped:access.stopped, grants:!access.granted ? [] : [{id:'fixture-deploy',state:'approved',executor_id:access.executor,
      account_id:provider.accountId, permissions:['workers:write']}]}});
  });
  const run = async (...flags) => f.run(...flags);
  await arrange?.({root, provider});
  assert.equal(await run(),0,'predecessor deploy');
  assert.equal((await read()).ownerClaim.outcome,'claimed');
  const deployFile = join(root,'deploy.json');
  await writeFile(deployFile,JSON.stringify({...JSON.parse(await readFile(deployFile)),installerJob:job}));
  git('commit','-qam','Declare installer job on upgrade');
  return {run, read, access, pair, provider, db, origin, issuer, installationId, root, statePath,
    keyFile:async () => join(root,'.rer','deploy',(await read()).installerKey.keyFile),
    publicRing:() => JSON.parse(provider.state.version.resources.bindings.find(row => row.name === binding).text),
    update:() => git('commit','--allow-empty','-qm','Next release'), claimCount:() => claims};
}
