import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { cloudflare } from '../provider.mjs';
import { providerFailure } from '../diagnostics.mjs';
import { ownerTarget, ownerPlan, ownerDeploy, ownerHealth } from '../index.mjs';
import { ownerPutBack } from '../owner-put-back.mjs';
import { ownerSecret } from '../owner-secret.mjs';
import { main as ownerCli } from '../owner-cli.mjs';
import { hash } from '../validation.mjs';
import { installationRotation } from './installation-rotation.mjs';
import { ownerProvider } from './owner-provider.mjs';
import { ownerPairingSettings } from '../pairing-inputs.mjs';
import { withDeployEnvironment } from '../../../cli/deploy-inputs.mjs';
import { declarationFor } from '../../../cli/deploy-command.mjs';
import { saveSecrets } from '../../../cli/deploy-secrets.mjs';
import { localOperation } from '../../../onboarding/local/operation.mjs';

const build = text => ({ version:1, source:{sha:hash(text).slice(0,40),tree:'6'.repeat(40)},run:{id:'0',attempt:'1'},main:'index.js',
  modules:[{path:'index.js',base64:Buffer.from(text).toString('base64'),sha256:hash(text)}],assets:[],migrations:[] });
const declaration = {version:1,project:'runeditrun/penny',compatibilityDate:'2026-09-08',r2:[{binding:'FILES'}],crons:['* * * * *']};
async function setup(t, declared = declaration, {maxRequests} = {}) {
  const provider = ownerProvider({creationDates:true}); t.after(() => provider.close());
  const dir = await realpath(await mkdtemp(join(tmpdir(),'owner-identity-'))); t.after(() => rm(dir,{recursive:true,force:true}));
  // Cloudflare can take longer than the 90 s readiness window to turn a new Worker's route on (walk h's rig took 26.5 s).
  let now = 0;
  const fetch = async (input, init = {}) => { if (init.method === 'POST' && new URL(input).pathname.endsWith('/subdomain')) now += 95_000; return provider.fetch(input, init); };
  const api = cloudflare({...provider,fetch,maxRequests});
  const target = await ownerTarget(api,{project:declaration.project,environment:'production'});
  const artifact = build('export default {scheduled() {},fetch(){return new Response("first")}}');
  const args = {api,target,artifact,plan:ownerPlan(target,declared,artifact),statePath:join(dir,'state.json'),fetch:provider.fetch,
    healthOptions:{now:() => now,sleep:async ms => { now += ms; }}};
  return {...provider,args};
}
function change(args, text = 'next') {
  const artifact = build(`export default {scheduled() {},fetch(){return new Response("${text}")}}`);
  return {...args,artifact,plan:ownerPlan(args.target,declaration,artifact)};
}

async function recoverInterruptedPairing(t, oldType, staleOn) {
  const setting = {RER_IMPORT_DOOR:'off'};
  const legacy = {...declaration,secrets:[{binding:'RER_IMPORT_DOOR',environment:'RER_IMPORT_DOOR',optional:true}]};
  const {args,state} = await setup(t,oldType === 'secret_text' ? legacy : declaration);
  const initialPlan = oldType === 'secret_text' ? args.plan : ownerPlan(args.target,declaration,args.artifact,{env:setting});
  await ownerDeploy({...args,env:setting,plan:initialPlan});
  if (staleOn) {
    state.version.resources.bindings = state.version.resources.bindings.filter(({name}) => name !== 'RER_IMPORT_DOOR');
  }
  const priorVersion = state.version.id;

  const next = change(args);
  const pairing = {RER_OWNER_CLAIM_INSTALLATION_ID:'replacement'};
  const deploy = {...next,env:pairing,plan:ownerPlan(args.target,declaration,next.artifact,{env:pairing})};
  const staleUploader = {...args.api,async request(path, options) {
    const result = await args.api.request(path,options);
    if (options?.method === 'PUT' && path.endsWith('?bindings_inherit=strict')) {
      const other = row => row.name !== 'RER_IMPORT_DOOR';
      state.secrets = state.secrets.filter(other);
      state.settings.bindings = state.settings.bindings.filter(other);
      state.version.resources.bindings = state.version.resources.bindings.filter(other);
      if (staleOn) {
        const stale = {type:'plain_text',name:'RER_IMPORT_DOOR',text:'on'};
        state.settings.bindings.push(stale);
        state.version.resources.bindings.push(stale);
      }
      if (oldType === 'secret_text') throw new Error('fixture lost the upload response');
    }
    return result;
  }};
  await assert.rejects(ownerDeploy({...deploy,api:staleUploader}),/fixture lost the upload response|binding-readback-mismatch/);
  assert.ok(JSON.parse(await readFile(args.statePath,'utf8')).pendingUpload);
  if (oldType === 'plain_text' && staleOn) {
    // An older controller saved only the fingerprint: its recovery needs the earlier version.
    const saved = JSON.parse(await readFile(args.statePath,'utf8'));
    assert.equal(saved.pendingUpload.importDoor,'off');
    delete saved.pendingUpload.importDoor;
    await writeFile(args.statePath,JSON.stringify(saved));
    const writes = state.writes.length;
    const missingHistory = {...args.api,async request(path, options) {
      if (path.endsWith(`/versions/${priorVersion}`)) throw Object.assign(new Error('fixture missing prior version'),{status:404});
      return args.api.request(path,options);
    }};
    const expanded = {...declaration,r2:[...declaration.r2,{binding:'EXTRA'}]};
    const plan = ownerPlan(args.target,expanded,next.artifact,{env:pairing});
    await assert.rejects(ownerDeploy({...deploy,api:missingHistory,plan}),/fixture missing prior version/);
    assert.equal(state.writes.length,writes);
  }
  const refusingRepair = {...args.api, async request(path, options) {
    if (options?.method === 'PUT' && path.endsWith('?bindings_inherit=strict')) throw new Error('fixture refused the first repair upload');
    return args.api.request(path,options);
  }};
  await assert.rejects(ownerDeploy({...deploy,api:refusingRepair}),/fixture refused the first repair upload/);
  assert.equal((await ownerDeploy(deploy)).receipt.changed,true);
  assert.deepEqual(state.settings.bindings.find(({name}) => name === 'RER_IMPORT_DOOR'),{type:'plain_text',name:'RER_IMPORT_DOOR',text:'off'});
  assert.equal((await ownerDeploy(deploy)).receipt.changed,false);
}

// After the upload's answer is lost, each current read (`settings`, `serving`) shows the uploaded
// switch ('kept'), no switch ('omitted') or a stale open row ('on'). `legacy`: the retry starts
// from a record that holds only the fingerprint, as older controllers saved it. `refused`: the
// implicit retry must refuse before any provider write and complete only on an explicit choice.
async function keepInterruptedSwitch(t, intended, {settings: settingsRead = 'kept', serving: servingRead = 'kept', legacy = false, refused = false} = {}) {
  const {args,state} = await setup(t);
  const settings = value => ({RER_IMPORT_DOOR:value});
  await ownerDeploy({...args,plan:ownerPlan(args.target,declaration,args.artifact,{env:settings('on')})});
  const next = change(args);
  const lostResponse = {...args.api,async request(path, options) {
    const result = await args.api.request(path,options);
    if (options?.method === 'PUT' && path.endsWith('?bindings_inherit=strict')) throw new Error('fixture lost the upload response');
    return result;
  }};
  const explicit = {...next,plan:ownerPlan(args.target,declaration,next.artifact,{env:settings(intended)})};
  const door = rows => rows.find(({name}) => name === 'RER_IMPORT_DOOR')?.text;
  const liveDoor = () => door(state.settings.bindings), servingDoor = () => door(state.version.resources.bindings);
  const saved = async () => JSON.parse(await readFile(args.statePath,'utf8'));
  await assert.rejects(ownerDeploy({...explicit,api:lostResponse}),/fixture lost the upload response/);
  const interrupted = await saved();
  assert.equal(interrupted.receipt.config.vars.RER_IMPORT_DOOR,'on');
  assert.equal(interrupted.pendingUpload.importDoor,intended);
  assert.equal(liveDoor(),intended);
  assert.equal(servingDoor(),intended);
  const read = (rows, shown) => shown === 'kept' ? rows : [...rows.filter(row => row.name !== 'RER_IMPORT_DOOR'),
    ...(shown === 'on' ? [{type:'plain_text',name:'RER_IMPORT_DOOR',text:'on'}] : [])];
  state.settings.bindings = read(state.settings.bindings,settingsRead);
  state.version.resources.bindings = read(state.version.resources.bindings,servingRead);
  if (legacy) {
    delete interrupted.pendingUpload.importDoor;
    await writeFile(args.statePath,JSON.stringify(interrupted));
  }
  const uploads = () => state.writes.filter(row => row.method === 'PUT' && row.path === '/workers/scripts/penny-production').length;
  const before = {writes:state.writes.length,uploads:uploads(),settings:liveDoor(),serving:servingDoor()};
  let retry = next;
  if (refused) {
    // Nothing affirms which switch the interrupted upload wrote: neither the earlier version's
    // on nor one remaining or stale read answers for it.
    await assert.rejects(ownerDeploy(next),/RER_IMPORT_DOOR cannot be read/);
    assert.equal(state.writes.length,before.writes);
    const kept = await saved();
    assert.deepEqual(kept.receipt,interrupted.receipt);
    assert.equal(kept.pendingUpload.fingerprint,interrupted.pendingUpload.fingerprint);
    assert.deepEqual({settings:liveDoor(),serving:servingDoor()},{settings:before.settings,serving:before.serving});
    retry = explicit;
  }
  assert.equal((await ownerDeploy(retry)).receipt.config.vars.RER_IMPORT_DOOR,intended);
  assert.equal(liveDoor(),intended);
  assert.equal(servingDoor(),intended);
  assert.equal((await saved()).pendingUpload,undefined);
  // Both reads and the fingerprint agree with the interrupted upload: it is finished, not sent again.
  if (!refused && settingsRead === 'kept' && servingRead === 'kept') assert.equal(uploads(),before.uploads);
}

test('owner re-pair replaces legacy trust, preserves unrelated secrets and still requires the prior receipt; a pairing applies without a build', async t => {
  const legacy = {...declaration,secrets:[...ownerPairingSettings,'OTHER_CREDENTIAL'].map(name => ({binding:name,environment:name}))};
  const {args,state,accountId,token} = await setup(t,legacy,{maxRequests:Infinity});
  const root = dirname(args.statePath);
  const previous = {...Object.fromEntries(legacy.secrets.map(({binding}) => [binding,`previous-${binding}`])),RER_IMPORT_DOOR:'off'};
  await ownerDeploy({...args,env:previous});
  await writeFile(join(root,'deploy.json'),JSON.stringify(legacy));
  const originalWrites = state.writes.length;
  await assert.rejects(ownerSecret({...args,changes:[{binding:'RER_IMPORT_DOOR',value:'off '}]}),/RER_IMPORT_DOOR must be on or off/);
  await assert.rejects(ownerSecret({...args,changes:[{binding:'RER_IMPORT_DOOR',publicDefault:'off '}]}),/RER_IMPORT_DOOR must be on or off/);
  const cliEnv = {CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:token};
  const cliOptions = {cwd:root,fetch:args.fetch};
  const cliTarget = ['--declaration','deploy.json','--environment','production','--state',args.statePath];
  await assert.rejects(ownerCli(['secret',...cliTarget,'--set','RER_IMPORT_DOOR'],cliEnv,cliOptions),/missing-secret-RER_IMPORT_DOOR/);
  const declarationPrefix = JSON.stringify(declaration).slice(0,-1);
  for (const vars of ['"vars":{"RER_IMPORT_DOOR":"off ","RER_IMPORT_DOOR":"on"}',
    '"vars":{"RER_IMPORT_DOOR":"off ","RER_IMPORT_\\u0044OOR":"on"}',
    '"vars":{"RER_IMPORT_DOOR":"off "},"vars":{"RER_IMPORT_DOOR":"on"}']) {
    await writeFile(join(root,'deploy.json'),`${declarationPrefix},${vars}}`);
    await assert.rejects(ownerCli(['deploy',...cliTarget],cliEnv,cliOptions),{code:'duplicate-deploy-binding-field'});
  }
  await writeFile(join(root,'unrelated-deployment.json'),JSON.stringify({...declaration,project:'runeditrun/other'}));
  await writeFile(join(root,'deploy.json'),`${declarationPrefix},"project":"runeditrun/penny"}`);
  await assert.rejects(declarationFor(root,{}),{code:'duplicate-deploy-binding-field'});
  const doorSecret = {binding:'RER_IMPORT_DOOR',environment:'RER_IMPORT_DOOR',default:'off'};
  await writeFile(join(root,'deploy.json'),JSON.stringify({...declaration,vars:{RER_IMPORT_DOOR:'on'},secrets:[doorSecret]}));
  await assert.rejects(ownerCli(['secret',...cliTarget,'--set','RER_IMPORT_DOOR'],{...cliEnv,RER_IMPORT_DOOR:'on'},cliOptions),{code:'duplicate-import-door-binding'});
  const requests = t.mock.fn(() => { throw new Error('unexpected dispatch'); });
  for (const [fields, rule] of [
    [{version:2}, 'invalid-owner-declaration'],
    [{compatibilityDate:'2024-02-30'}, 'invalid-owner-declaration'],
    [{compatibilityDate:'1900-02-29'}, 'invalid-owner-declaration'],
    [{r2:[{binding:'FILES',locationHint:'unknown'}]}, 'invalid-r2-location-hint'],
    [{r2:[{binding:'FILES',optional:false}]}, 'invalid-optional-bucket'],
    [{publicSettings:'MAIL_PROVIDER'}, 'invalid-public-settings'],
    [{queues:[{binding:'JOBS', consumer:{batch_size:'ten'}}]}, 'invalid-consumer-setting'],
    [{secrets:[{...doorSecret,environment:123}]}, 'invalid-secret-environment'],
    [{vars:{RER_IMPORT_DOOR:'on'},secrets:[{binding:'RER_IMPORT_DOOR',environment:123,optional:true}]}, 'invalid-secret-environment'],
    [{secrets:[{...doorSecret,extra:true}]}, 'invalid-owner-declaration'],
  ]) {
    await writeFile(join(root,'deploy.json'),JSON.stringify({...declaration,...fields}));
    assert.throws(() => ownerPlan(args.target, {...declaration,...fields}, args.artifact), new RegExp(rule));
    await assert.rejects(declarationFor(root,{}), new RegExp(rule));
    for (const command of [['deploy'], ['secret','--unset','RER_IMPORT_DOOR']]) {
      await assert.rejects(ownerCli([...command,...cliTarget],cliEnv,{cwd:root,fetch:requests}), new RegExp(rule));
    }
  }
  await writeFile(join(root,'deploy.json'),'{');
  await assert.rejects(declarationFor(root,{}), /Malformed owner-account deploy declaration/);
  assert.equal((await declarationFor(root,{deployDeclaration:'unrelated-deployment.json'})).value.project,'runeditrun/other');
  await rm(join(root,'deploy.json'));
  await writeFile(join(root,'notes.json'),'{');
  await writeFile(join(root,'metadata.json'),'{"version":1,"project":"unrelated","description":"ordinary metadata"}');
  const customPath = join(root,'owner-settings.json');
  await writeFile(customPath,JSON.stringify({...declaration,compatibilityDate:null}));
  await assert.rejects(declarationFor(root,{}), /invalid-owner-declaration/);
  for (const kind of ['kv','services']) {
    await writeFile(customPath, JSON.stringify({version:1, project:declaration.project, [kind]:[]}));
    await assert.rejects(declarationFor(root,{}), /owner-settings\.json.*invalid-owner-declaration/);
  }
  await writeFile(customPath,JSON.stringify(declaration));
  await assert.rejects(declarationFor(root,{}), /ambiguous/);
  await rm(customPath);
  assert.equal((await declarationFor(root,{})).path,'unrelated-deployment.json');
  assert.equal(requests.mock.callCount(),0);
  for (const defaults of [{secrets:[doorSecret]}, {vars:{RER_IMPORT_DOOR:'on'},
    secrets:[{binding:'RER_IMPORT_DOOR',environment:'RER_IMPORT_DOOR',optional:true}]}]) {
    await writeFile(join(root,'deploy.json'),JSON.stringify({...declaration,...defaults}));
    assert.equal((await ownerCli(['address',...cliTarget],cliEnv,cliOptions)).exists,true);
  }
  assert.equal(state.writes.length,originalWrites);
  assert.equal(state.secrets.find(({name}) => name === 'RER_IMPORT_DOOR')?.value,'off');

  const setPairing = (env, declared = declaration, publicDefaults) => ({...args,env,plan:ownerPlan(args.target,declared,args.artifact,{env,publicDefaults})});

  // A replacement claim ring omits the old Business settings trust.
  const replacement = {
    RER_OWNER_CLAIM_ISSUER:'https://business.example.test',
    RER_OWNER_CLAIM_INSTALLATION_ID:'new-installation',
    RER_OWNER_CLAIM_APP_ORIGIN:'https://app.example.test',
    RER_OWNER_CLAIM_PUBLIC_KEYS:'{}',
  };
  const invalidTrust = {...declaration,vars:{RER_OWNER_CLAIM_ISSUER:42}};
  assert.throws(() => setPairing(replacement, invalidTrust), /invalid-public-variable/);
  const invalidDefault = {...declaration,vars:{PUBLIC_MODE:42}, secrets:[{binding:'PUBLIC_MODE',environment:'PUBLIC_MODE',optional:true}]};
  assert.throws(() => setPairing({}, invalidDefault, {PUBLIC_MODE:'auto'}), /invalid-public-variable/);
  const deployment = setPairing(replacement);
  await ownerDeploy(deployment);
  assert.deepEqual(state.secrets.find(({name}) => name === 'RER_IMPORT_DOOR'),{name:'RER_IMPORT_DOOR',value:'off'});
  assert.ok(!state.settings.bindings.some(({name}) => name === 'RER_BUSINESS_TRUST'));

  // The switch can be changed explicitly, and its new plain binding survives
  // subsequent deployments that leave the switch out of their local settings.
  const switchSetting = text => state.settings.bindings.some(binding => binding.name === 'RER_IMPORT_DOOR' && binding.type === 'plain_text' && binding.text === text);
  const optionalSwitch = {...declaration,secrets:[{binding:'RER_IMPORT_DOOR',environment:'RER_IMPORT_DOOR',optional:true}]};
  const savedOn = setPairing({...replacement,RER_IMPORT_DOOR:'on'},optionalSwitch);
  await ownerDeploy(savedOn);
  assert.ok(switchSetting('on'));
  await ownerDeploy(setPairing({...replacement,RER_IMPORT_DOOR:'off'},optionalSwitch));
  assert.ok(switchSetting('off'));
  await writeFile(join(root,'deploy.json'),JSON.stringify(optionalSwitch));
  await saveSecrets(root,'production',{RER_IMPORT_DOOR:'on'});
  const project = {root,adapter:{deploy:{declaration:'deploy.json',managesHostedOwner:true}}};
  const saved = await withDeployEnvironment(project,{environment:'production'},{progress() {}},() => {
    assert.equal(process.env.RER_IMPORT_DOOR,'on');
    return ownerDeploy(setPairing({...replacement,RER_IMPORT_DOOR:process.env.RER_IMPORT_DOOR},optionalSwitch));
  });
  assert.equal(saved.receipt.changed,false);
  assert.ok(switchSetting('off'),'a saved on value cannot undo the installed off switch');
  // Re-pair from saved settings while the settings read omits the installed switch.
  const rePair = () => withDeployEnvironment(project,{environment:'production'},{progress() {}},() =>
    ownerDeploy(setPairing({...replacement,RER_IMPORT_DOOR:process.env.RER_IMPORT_DOOR},optionalSwitch)));
  state.settings.bindings = state.settings.bindings.filter(row => row.name !== 'RER_IMPORT_DOOR');
  assert.equal((await rePair()).receipt.config.vars.RER_IMPORT_DOOR,'off');
  assert.ok(switchSetting('off'));
  state.settings.bindings = state.settings.bindings.filter(row => row.name !== 'RER_IMPORT_DOOR');
  state.version.resources.bindings = state.version.resources.bindings.filter(row => row.name !== 'RER_IMPORT_DOOR');
  assert.equal((await rePair()).receipt.config.vars.RER_IMPORT_DOOR,'off','the authenticated receipt preserves off');
  state.version.resources.bindings.find(row => row.name === 'RER_IMPORT_DOOR').text = 'on';
  const writesBeforeDecision = state.writes.length;
  await assert.rejects(rePair(), /RER_IMPORT_DOOR evidence/);
  assert.equal(state.writes.length,writesBeforeDecision);
  await ownerDeploy(setPairing({...replacement,RER_IMPORT_DOOR:'off'},optionalSwitch));
  assert.ok(switchSetting('off'));
  const unsafeSecretDefault = {...declaration,secrets:[{binding:'RER_IMPORT_DOOR',environment:'RER_IMPORT_DOOR',default:'off '}]};
  const unsafePublicDefault = {...optionalSwitch,vars:{RER_IMPORT_DOOR:'off '}};
  const duplicateDoor = {...declaration,secrets:[{...unsafeSecretDefault.secrets[0],default:'off'},...unsafeSecretDefault.secrets]};
  const mixedDoor = {...declaration,secrets:duplicateDoor.secrets.slice(0,1),vars:{RER_IMPORT_DOOR:'on'}};
  const competingOptional = {...mixedDoor,secrets:[{...doorSecret,optional:true}]};
  const beforeInvalidDefaults = state.writes.length;
  for (const [invalid,code] of [[unsafeSecretDefault,'invalid-import-door-value'],[unsafePublicDefault,'invalid-import-door-value'],
    [duplicateDoor,'duplicate-import-door-binding'],[mixedDoor,'duplicate-import-door-binding'],[competingOptional,'invalid-import-door-value']]) {
    await assert.rejects(withDeployEnvironment(project,{environment:'production'},{progress() {}},() => {
      assert.equal(process.env.RER_IMPORT_DOOR,'on');
      return ownerDeploy(setPairing({...replacement,RER_IMPORT_DOOR:process.env.RER_IMPORT_DOOR},invalid));
    }),{code});
  }
  assert.throws(() => setPairing(replacement,mixedDoor),{code:'duplicate-import-door-binding'});
  assert.equal(state.writes.length,beforeInvalidDefaults);
  assert.equal((await ownerDeploy(deployment)).receipt.changed,false);
  await ownerDeploy(setPairing(replacement,optionalSwitch));
  assert.ok(switchSetting('off'),'legacy declarations keep an installed plain switch');
  const plainDefault = {...declaration,vars:{RER_IMPORT_DOOR:'on'}};
  await ownerDeploy(setPairing(replacement,plainDefault));
  assert.ok(switchSetting('off'),'a declaration default cannot open an installed door');
  const publicDefault = {...optionalSwitch,vars:{RER_IMPORT_DOOR:'on'}};
  await ownerDeploy(setPairing({...replacement,RER_IMPORT_DOOR:'on'},publicDefault,{RER_IMPORT_DOOR:'on'}));
  assert.ok(switchSetting('on'));
  await ownerDeploy(setPairing({...replacement,RER_IMPORT_DOOR:'off'},publicDefault,{RER_IMPORT_DOOR:'on'}));
  assert.ok(switchSetting('off'),'explicit off takes precedence over optional public transport');
  const alias = {...declaration,secrets:[{binding:'RER_IMPORT_DOOR',environment:'FIXTURE_IMPORT_DOOR',optional:true}]};
  await ownerDeploy(setPairing({...replacement,FIXTURE_IMPORT_DOOR:'on'},alias));
  assert.ok(switchSetting('on'));
  await ownerDeploy(setPairing({...replacement,FIXTURE_IMPORT_DOOR:'off'},alias));
  assert.ok(switchSetting('off'),'an explicit environment alias can close the installed door');
  assert.throws(() => setPairing({...replacement,FIXTURE_IMPORT_DOOR:'off '},alias),/RER_IMPORT_DOOR must be on or off/);
  assert.throws(() => setPairing(replacement,alias,{RER_IMPORT_DOOR:'off '}),/RER_IMPORT_DOOR must be on or off/);
  const secretDefault = {...alias,secrets:[{binding:'RER_IMPORT_DOOR',environment:'FIXTURE_IMPORT_DOOR',default:'off '}]};
  assert.throws(() => setPairing(replacement,secretDefault),/RER_IMPORT_DOOR must be on or off/);
  assert.deepEqual(state.secrets,[{name:'OTHER_CREDENTIAL',value:previous.OTHER_CREDENTIAL}]);
  for (const [name,text] of Object.entries(replacement)) {
    assert.deepEqual(state.settings.bindings.find(binding => binding.name === name),{type:'plain_text',name,text});
  }
  assert.ok(!state.settings.bindings.some(({name}) => name === 'RER_BUSINESS_TRUST'));

  // The old deploy kit could have uploaded this same plan while inheriting the
  // stale trust. Redeploying it with the same fingerprint still retires it.
  state.secrets.push({name:'RER_BUSINESS_TRUST',value:previous.RER_BUSINESS_TRUST});
  state.settings.bindings.push({name:'RER_BUSINESS_TRUST',type:'secret_text'});
  assert.equal((await ownerDeploy(deployment)).receipt.changed,true);
  assert.ok(switchSetting('off'));
  assert.deepEqual(state.secrets,[{name:'OTHER_CREDENTIAL',value:previous.OTHER_CREDENTIAL}]);

  const bytes = await readFile(args.statePath), writes = state.writes.length;
  await rm(args.statePath);
  await assert.rejects(ownerDeploy(deployment),error => error.message === 'resource-name-collision' && error.resource === 'worker:penny-production');
  assert.equal(state.writes.length,writes);
  await writeFile(args.statePath,bytes,{mode:0o600});
  assert.equal((await ownerDeploy(deployment)).receipt.changed,false);
  assert.equal(state.writes.length,writes); assert.deepEqual(await readFile(args.statePath),bytes);

  for (const oldType of ['secret_text','plain_text']) {
    for (const staleOn of [false,true]) await recoverInterruptedPairing(t,oldType,staleOn);
  }
  const omitted = {settings:'omitted',serving:'omitted'};
  // The upload's own recorded off stands whatever the current reads show, omit or contradict.
  for (const reads of [{},{settings:'omitted'},omitted,{settings:'omitted',serving:'on'},{settings:'on',serving:'on'}]) await keepInterruptedSwitch(t,'off',reads);
  // An older record holds no switch. A remaining off still closes the door without another answer.
  for (const reads of [{},{settings:'omitted'},{serving:'omitted'}]) await keepInterruptedSwitch(t,'off',{...reads,legacy:true});
  // Without an off, a missing or stale read cannot reopen the door the interrupted upload closed.
  for (const reads of [omitted,{settings:'omitted',serving:'on'},{settings:'on',serving:'omitted'},{settings:'on',serving:'on'}]) await keepInterruptedSwitch(t,'off',{...reads,legacy:true,refused:true});
  // An interrupted upload that kept the door open is finished from its own recorded on,
  await keepInterruptedSwitch(t,'on',omitted);
  // or, under an older record, from both current reads and its fingerprint; anything less asks.
  await keepInterruptedSwitch(t,'on',{legacy:true});
  for (const reads of [omitted,{settings:'omitted'},{serving:'omitted'}]) await keepInterruptedSwitch(t,'on',{...reads,legacy:true,refused:true});
  await pairWithoutBuild(t);
});

test('Worker ownership checks each receipt identity even if a replacement preserves its fingerprint', async t => {
  for (const field of ['versionId','deploymentId','etag']) await t.test(field, async t => {
    const {args,state} = await setup(t);
    await ownerDeploy(args);
    // The first deploy comes up whole after a slow route switch: the readiness wait starts once route and schedules are on.
    assert.equal(state.subdomain,true); assert.deepEqual(state.schedules.map(row => row.cron),['* * * * *']);
    // Settings and the old fingerprint remain intact; only the provider identity changes.
    if (field === 'versionId') {
      state.version.id = randomUUID(); state.deployments[0].versions[0].version_id = state.version.id;
    } else if (field === 'deploymentId') state.deployments[0].id = randomUUID();
    else state.version.resources.script.etag = 'replacement-etag';
    const bytes = await readFile(args.statePath), writes = state.writes.length;
    await assert.rejects(ownerDeploy(change(args)), error => error.message === 'owned-resource-replaced' && error.resource === 'worker:penny-production');
    assert.equal(state.writes.length,writes);
    assert.deepEqual(await readFile(args.statePath),bytes);
  });
});

test('an interrupted deploy reads back its route and preserves the pending upload identity', async t => {
  for (const becomesLive of [true, false]) {
    const fixture = await setup(t);
    const path = '/workers/scripts/penny-production/subdomain';
    let writes = 0, readsAfterWrite = 0, health = 0, lateResponse;
    const fetch = async (input, init) => {
      const url = new URL(input);
      if (url.pathname === '/health') {
        assert.equal(fixture.state.subdomain, true);
        health++;
      }
      if (!url.pathname.endsWith(path)) return fixture.fetch(input, init);
      if (init.method === 'POST') {
        writes++;
        // The client's timeout ends its wait. The provider may still apply the POST.
        await delay(60_000, undefined, { signal: init.signal }).catch(() => {});
        if (becomesLive) lateResponse = delay(50).then(() => fixture.fetch(input,{...init,signal:undefined}));
        init.signal.throwIfAborted();
      }
      if (writes) readsAfterWrite++;
      return fixture.fetch(input, init);
    };
    const provider = cloudflare({...fixture,fetch});
    const api = {...provider,request:(endpoint,options) => provider.request(endpoint,
      endpoint === path && options?.method === 'POST' ? {...options,deadlineMs:250} : options)};
    let now = 0;
    const run = ownerDeploy({...fixture.args,api,fetch,
      healthOptions:{now:() => now,sleep:async ms => { await lateResponse; now += ms; }}});
    if (becomesLive) {
      const {receipt} = await run.catch(async error => {
        const response = await lateResponse;
        assert.fail(`deploy failed although the route enable later returned ${response?.status}: ${providerFailure(error)}`);
      });
      assert.equal((await lateResponse).status, 200);
      assert.equal(receipt.origin, 'https://penny-production.fixture-account.workers.dev');
      assert.equal(receipt.health.ok, true);
      assert.ok(health > 0);
    } else {
      await assert.rejects(run, error => {
        assert.match(providerFailure(error), /penny-production\.fixture-account\.workers\.dev/);
        assert.match(providerFailure(error), /POST .*\/workers\/scripts\/penny-production\/subdomain/);
        assert.match(providerFailure(error), /could not be confirmed \(elapsed \d+ ms\)/);
        return true;
      });
      assert.equal(health, 0);
    }
    assert.equal(writes, 1);
    assert.ok(readsAfterWrite > 1);
  }

  // The first deploy ends before its new address answers. Every later run still gives that address its five minutes,
  // up to five minutes after its first answer; an address that was live before, and a broken app, are told as soon as ever.
  for (const rebuild of [false, true]) {
    const {args:first,state:account} = await setup(t);
    const uploads = () => account.writes.filter(row => row.method === 'PUT' && row.path.endsWith('/workers/scripts/penny-production')).length;
    const answers = status => () => new Response('not here',{status});
    // Runs one deploy whose address gives `other` for its first `seconds`; returns how long the run waited.
    const deployed = async (args, seconds, other = answers(404)) => {
      const start = args.healthOptions.now();
      account.healthOverride = () => {
        if (args.healthOptions.now() - start < seconds * 1000) return other();
        account.healthOverride = null;
        return args.fetch('https://penny-production.fixture-account.workers.dev/health');
      };
      const error = await ownerDeploy(args).then(() => null, error => error);
      account.healthOverride = null;
      return {error,waited:(args.healthOptions.now() - start) / 1000};
    };
    const never = await deployed(first,Infinity);
    assert.match(never.error.message,/health-http-failed-last-status-404/);
    assert.ok(never.waited >= 300 && never.waited < 420,`${never.waited}`);
    const again = rebuild ? change(first) : first;
    const broken = await deployed(again,Infinity,answers(500));
    assert.match(broken.error.message,/health-http-failed/);
    assert.ok(broken.waited <= 100,`${broken.waited}`);
    const late = await deployed(again,200);
    assert.equal(late.error,null);
    assert.ok(late.waited >= 200);
    const elsewhere = await deployed(again,60);
    assert.equal(elsewhere.error,null);
    assert.equal(uploads(),rebuild ? 2 : 1);
    const record = JSON.parse(await readFile(first.statePath));
    record.addressAnsweredAt = new Date(Date.parse(record.addressAnsweredAt) - 86_400_000).toISOString();
    await writeFile(first.statePath,JSON.stringify(record));
    const down = await deployed(again,Infinity);
    assert.match(down.error.message,/health-http-failed/);
    assert.ok(down.waited <= 32,`${down.waited}`);
  }

  const {args,state,fail} = await setup(t);
  fail('PUT',/^\/workers\/scripts\/penny-production\/schedules$/);
  await assert.rejects(ownerDeploy(args),/provider-http-500/);
  state.deployments[0].id = randomUUID();
  const writes = state.writes.length, bytes = await readFile(args.statePath);
  await assert.rejects(ownerDeploy(args),error => error.message === 'owned-resource-replaced');
  assert.equal(state.writes.length,writes); assert.deepEqual(await readFile(args.statePath),bytes);

  // One busy moment at Cloudflare: a refused read is made once more, after what it asks for, and the deploy goes on.
  const busy = await setup(t), asked = [], dropped = [];
  let answers = [], onlyPath;
  const refusal = ({status,headers}) => new Response(new ReadableStream({
    start(stream) { stream.enqueue(Buffer.from('{"success":false,"errors":[{"code":971,"message":"Please wait"}]}')); stream.close(); },
    cancel() { dropped.push(status); }}),{status,headers});
  const fetch = async (input, init = {}) => {
    const method = init.method ?? 'GET', url = new URL(input);
    if (url.hostname === 'api.cloudflare.com') {
      const at = answers.findIndex(answer => (answer.method ?? 'GET') === method &&
        (onlyPath ? url.pathname.endsWith(onlyPath) : !asked.some(call => call.refused && call.path === url.pathname)));
      asked.push({method,path:url.pathname,at:performance.now(),refused:at >= 0});
      if (at >= 0) return refusal(answers.splice(at,1)[0]);
    }
    return busy.fetch(input,init);
  };
  const api = cloudflare({...busy,fetch,timeoutMs:3000});
  answers = [{status:429,headers:{'retry-after':'1'}},{status:503,headers:{'retry-after':new Date(Date.now() + 1000).toUTCString()}},{status:502}];
  assert.equal((await ownerDeploy({...busy.args,api})).receipt.changed,true);
  assert.deepEqual(answers,[]);
  assert.deepEqual(dropped,[429,503,502],'the body of each refused answer is dropped');
  const [first] = asked.filter(call => call.refused);
  assert.ok(asked.find(call => !call.refused && call.path === first.path && call.at > first.at).at - first.at >= 990,'Retry-After is waited out');
  // Busy twice, or for longer than the call may take: the answer stands, and the latter is not waited for.
  onlyPath = '/subdomain';
  for (const [refusals,reads] of [[[{status:503},{status:503}],2],[[{status:429,headers:{'retry-after':'60'}}],1]]) {
    answers = [...refusals]; asked.length = 0;
    const started = performance.now();
    await assert.rejects(api.request('/workers/subdomain'),error => error.status === refusals.at(-1).status);
    assert.equal(asked.length,reads); assert.ok(performance.now() - started < 3000);
  }
  // A change that meets the same answer is sent once.
  onlyPath = undefined;
  for (const status of [429,503]) {
    answers = [{method:'POST',status}]; asked.length = 0;
    await assert.rejects(api.request('/storage/kv/namespaces',{method:'POST',body:{title:'busy'}}),error => error.status === status);
    assert.equal(asked.length,1);
  }

  // Once the upload is live, a check Cloudflare answers late does not fail it, though the readiness window is over. One
  // it never answers does, without passing; the same deploy then finishes the checks and uploads nothing.
  const slow = await setup(t); await ownerDeploy(slow.args);
  let now = 0, silent = 2;
  const waiting = cloudflare({...slow,timeoutMs:2000,fetch:async (input, init = {}) => {
    if (slow.state.version.id !== live && new URL(input).pathname.endsWith('/secrets') && silent > 0) {
      silent -= 1; now += 50_000;
      await delay(10_000,undefined,{signal:init.signal}).catch(() => { throw init.signal.reason; });
    }
    return slow.fetch(input,init);
  }});
  let live = slow.state.version.id;
  const update = text => ({...change(slow.args,text),api:waiting,healthOptions:{now:() => now,sleep:async ms => { now += ms; }}});
  assert.equal((await ownerDeploy(update('late'))).receipt.health.ok,true);
  assert.equal(silent,0);
  live = slow.state.version.id; silent = Infinity;
  const silenced = update('silent');
  await assert.rejects(ownerDeploy(silenced),error => error.message === 'provider-transport-failed' && error.receipt.changed && !error.receipt.health.ok);
  silent = 0;
  const uploaded = slow.state.version.id;
  assert.notEqual(uploaded,live);
  assert.equal((await ownerDeploy(silenced)).receipt.changed,false);
  assert.equal(slow.state.version.id,uploaded);
  // An app that writes the time into its build is uploaded again. It can still go back to the version before this release.
  const {modules} = change(slow.args,'silent, built later').artifact, rebuilt = {...silenced.artifact,modules};
  assert.equal((await ownerDeploy({...silenced,artifact:rebuilt,plan:ownerPlan(slow.args.target,declaration,rebuilt)})).receipt.changed,true);
  assert.notEqual(slow.state.version.id,uploaded);
  await ownerPutBack({api:waiting,target:slow.args.target,statePath:slow.args.statePath,versionId:live});
  assert.equal(slow.state.deployments[0].versions[0].version_id,live);
});

test('state locks preserve the active owner, and a checkout build can wait for its install', async t => {
  const {args,state} = await setup(t);
  await writeFile(`${args.statePath}.lock`,'other-run\n');
  const calls = state.calls.length;
  await assert.rejects(ownerDeploy(args),/owner-state-locked/);
  assert.equal(state.calls.length,calls);
  assert.equal(await readFile(`${args.statePath}.lock`,'utf8'),'other-run\n');

  const root = dirname(args.statePath);
  const lockPath = join(root, '.wrangler/local-operation/active.json');
  const install = await localOperation(root, undefined, { action: 'install' });
  t.after(() => install.release());
  const bytes = await readFile(lockPath, 'utf8');
  const { startedAt } = JSON.parse(bytes);
  assert.ok(Date.parse(startedAt) <= Date.now());
  const progress = Promise.withResolvers();
  const contender = localOperation(root, undefined, {
    action: 'build', progress: progress.resolve, signal: AbortSignal.timeout(15000),
  });
  const notice = await Promise.race([progress.promise, contender]);
  assert.equal(typeof notice, 'string', 'the build must wait before acquiring the lock');
  for (const detail of ['install', root, startedAt]) assert.ok(notice.includes(detail), detail);
  assert.equal(await readFile(lockPath, 'utf8'), bytes);
  await install.release();
  const buildLock = await contender;
  assert.notEqual(buildLock.token, install.token);
  await buildLock.release();

  const preview = await localOperation(root, undefined, { action: 'preview' });
  t.after(() => preview.release());
  await assert.rejects(localOperation(root, undefined, { action: 'build' }), error => {
    const stopTarget = error.message.split(' preview --stop --cwd ')[1];
    return error.code === 'LOCAL_OPERATION_BUSY' && Boolean(stopTarget?.includes(root));
  });
});

test('first-upload recovery requires the pending fingerprint as binding and annotation, and a lost upload answer is settled in its own run or the next, never sent twice', async t => {
  const {args,state,fail} = await setup(t);
  const lose = how => fail('PUT',/^\/workers\/scripts\/penny-production$/,how);
  const uploads = () => state.writes.filter(write => write.method === 'PUT' && write.path === '/workers/scripts/penny-production').length;
  lose({afterApply:true,unreadable:true});
  await assert.rejects(ownerDeploy(args),/provider-transport-failed/);
  const annotation = state.version.annotations['workers/message'];
  state.version.annotations['workers/message'] = 'Deploy from the dashboard';
  const writes = state.writes.length, bytes = await readFile(args.statePath);
  await assert.rejects(ownerDeploy(change(args)),/uncertain-resource-create/);
  assert.equal(state.writes.length,writes); assert.deepEqual(await readFile(args.statePath),bytes);
  state.version.annotations['workers/message'] = annotation;
  lose({afterApply:true,unreadable:true});
  await assert.rejects(ownerDeploy(change(args)),/provider-transport-failed/);
  assert.equal((await ownerDeploy(change(args))).receipt.changed,true);
  assert.equal((await ownerDeploy(change(args))).receipt.changed,false);

  // Applied, but neither its answer nor a read confirmed it: the next run finishes it without an upload.
  lose({afterApply:true,unreadable:true});
  await assert.rejects(ownerDeploy(change(args,'later')),/provider-transport-failed/);
  let sent = uploads();
  assert.equal((await ownerDeploy(change(args,'later'))).receipt.changed,true);
  assert.equal(uploads(),sent);

  // Applied, but its answer was lost: the same run finds it live, finishes it and keeps the way back.
  const record = async () => JSON.parse(await readFile(args.statePath,'utf8'));
  for (const [code,how] of [['third',{afterApply:true}],['fourth',{afterApply:true,status:503}]]) {
    const prior = (await record()).receipt.provider.versionId;
    lose(how); sent = uploads();
    assert.equal((await ownerDeploy(change(args,code))).receipt.changed,true);
    assert.equal(uploads(),sent + 1);
    const {receipt,pendingUpload} = await record();
    assert.equal(pendingUpload,undefined);
    assert.equal(receipt.provider.versionId,state.version.id);
    assert.equal(receipt.previous.provider.versionId,prior);
  }

  // Not applied: the run stops with the upload pending and does not send it again. The next run does.
  const live = state.version.id;
  lose({status:503}); sent = uploads();
  await assert.rejects(ownerDeploy(change(args,'fifth')),error => error.message === 'provider-http-503' && error.unverifiedUpload === true);
  assert.equal(uploads(),sent);
  assert.equal(state.version.id,live);
  assert.equal((await ownerDeploy(change(args,'fifth'))).receipt.changed,true);
  assert.equal((await record()).receipt.previous.provider.versionId,live);
});

test('a replaced R2 bucket, or a D1, KV or Queue record without its identity, refuses an upgrade before any write', async t => {
  await t.test('r2 replaced', async t => {
    const {args,state,foreign} = await setup(t);
    await ownerDeploy(args);
    const saved = JSON.parse(await readFile(args.statePath,'utf8'));
    assert.equal(saved.owned.r2['penny-production-files'].id,state.buckets[0].creation_date);
    state.buckets.splice(0,1); foreign.r2('penny-production-files');
    const writes = state.writes.length;
    await assert.rejects(ownerDeploy(change(args)),error => error.message === 'owned-resource-replaced' && error.resource === 'r2:penny-production-files');
    assert.equal(state.writes.length,writes);
  });
  await t.test('an optional bucket waits for R2, joins on a later deploy and is never dropped', async t => {
    const optional = {...declaration,d1:[{binding:'DB'}],r2:[{binding:'FILES',optional:true}]};
    const {args,state,fail} = await setup(t,optional);
    const off = () => fail('GET',/^\/r2\/buckets/,{status:403,errors:[{code:10042,message:'Please enable R2 through the Cloudflare Dashboard.'}]});
    const files = () => state.settings.bindings.filter(row => row.name === 'FILES');
    const saved = async () => JSON.parse(await readFile(args.statePath,'utf8'));
    // A token without the R2 permission, or a second reason beside 10042, is not an account without R2.
    for (const errors of [[{code:10000,message:'Authentication error'}],[{code:10042,message:'Please enable R2.'},{code:10000,message:'Authentication error'}]]) {
      fail('GET',/^\/r2\/buckets/,{status:403,errors});
      await assert.rejects(ownerDeploy(args),{message:'token-scope-missing-r2'});
    }
    // The same answer stops a declaration that must have its bucket, in Cloudflare's own words.
    off();
    await assert.rejects(ownerDeploy({...args,plan:ownerPlan(args.target,{...optional,r2:[{binding:'FILES'}]},args.artifact)}),
      error => error.message === 'provider-http-403' && error.providerRefusal.errors[0].code === 10042);
    assert.equal(state.writes.length,0);
    off();
    const first = await ownerDeploy(args);
    assert.deepEqual([first.bucketsLeftOut,files(),state.buckets,(await saved()).owned.r2],[['FILES'],[],[],{}]);
    assert.equal((await ownerHealth(args)).ok,true);
    off();
    assert.equal((await ownerDeploy(args)).receipt.changed,false);
    const database = (await saved()).owned.d1;
    const second = await ownerDeploy(args);
    assert.deepEqual([second.bucketsLeftOut,second.created],[[],['r2:penny-production-files']]);
    assert.deepEqual([files().length,(await saved()).owned.d1],[1,database]);
    // Declaring a held bucket optional leaves the recorded plan and its fingerprint as they were.
    const {fingerprint} = second.receipt, writes = state.writes.length;
    for (const r2 of [[{binding:'FILES'}],[{binding:'FILES',optional:true}]]) {
      const again = await ownerDeploy({...args,plan:ownerPlan(args.target,{...optional,r2},args.artifact)});
      assert.deepEqual([again.receipt.changed,again.receipt.fingerprint],[false,fingerprint]);
    }
    off();
    const next = build('export default {scheduled() {},fetch(){return new Response("next")}}');
    await assert.rejects(ownerDeploy({...args,artifact:next,plan:ownerPlan(args.target,optional,next)}),
      error => error.providerRefusal.errors[0].code === 10042);
    assert.deepEqual([state.writes.length,files().length],[writes,1]);
  });
  // After both creates are visible, replace only the second database. Even the first
  // database must receive no queries until all reconciled identities are known.
  {
    const provider = await setup(t,{...declaration,d1:[{binding:'DB'},{binding:'ARCHIVE'}]});
    const {args,state} = provider;
    let original;
    const api = cloudflare({...provider,async fetch(input, init) {
      const response = await provider.fetch(input,init);
      if (!original && new URL(input).pathname.endsWith('/d1/database') && init.method === 'GET' && state.databases.length === 2) {
        original = state.databases[1].uuid;
        state.databases[1].uuid = randomUUID();
      }
      return response;
    }});
    const name = args.plan.d1[1].name;
    const replaced = error => error.message === 'owned-resource-replaced' && error.resource === 'd1:'+name;
    await assert.rejects(ownerDeploy({...args,api}),replaced);
    assert.deepEqual(JSON.parse(await readFile(args.statePath,'utf8')).owned.d1[name],{status:'created',id:original});
    assert.ok(!state.calls.some(call => /\/(query|import)$/.test(call.path) || call.method === 'PUT'));
    state.databases[1].uuid = original;
    await ownerDeploy(args);
    const saved = JSON.parse(await readFile(args.statePath,'utf8'));
    saved.owned.d1[name].id = randomUUID();
    await writeFile(args.statePath,JSON.stringify(saved));
    const before = state.calls.length;
    await assert.rejects(ownerHealth(args),replaced);
    assert.ok(!state.calls.slice(before).some(call => /\/(query|import)$/.test(call.path)));
  }
  await t.test('sealed D1 columns survive interrupted rotation and retirement', t => installationRotation(t, setup, declaration));
  for (const [kind,binding] of [['d1','DB'],['kv','CACHE'],['queues','JOBS']]) await t.test(kind,async t => {
    const declared = {...declaration,[kind]:[{binding}]};
    const {args,state} = await setup(t,declared);
    await ownerDeploy(args);
    const saved = JSON.parse(await readFile(args.statePath,'utf8'));
    const name = args.plan[kind][0].name;
    delete saved.owned[kind][name].id;
    await writeFile(args.statePath,JSON.stringify(saved));
    const writes = state.writes.length;
    await assert.rejects(ownerDeploy(args),error => error.message === 'owned-resource-replaced' && error.resource === `${kind}:${name}`);
    assert.equal(state.writes.length,writes);
  });
});

test('a Worker replaced during asset upload is refused immediately before the Worker PUT', async t => {
  const {args,state} = await setup(t);
  await ownerDeploy(args);
  const bytes = await readFile(args.statePath);
  const next = change(args), html = '<h1>Next</h1>';
  next.artifact.assets = [{path:'index.html',base64:Buffer.from(html).toString('base64'),sha256:hash(html)}];
  next.plan = ownerPlan(args.target,declaration,next.artifact);
  let replaced = false;
  const api = {...args.api, async request(path,options) {
    const result = await args.api.request(path,options);
    if (path === '/workers/assets/upload?base64=true') { state.deployments[0].id = randomUUID(); replaced = true; }
    return result;
  }};
  await assert.rejects(ownerDeploy({...next,api}),error => error.message === 'owned-resource-replaced' && error.resource === 'worker:penny-production');
  assert.equal(replaced,true);
  assert.equal(state.writes.filter(x => x.method === 'PUT' && x.path === '/workers/scripts/penny-production').length,1);
  assert.deepEqual(await readFile(args.statePath),bytes);
});

// app.pair's trust applied by rer deploy --pair: one copy of the live version, no build, recorded for later deploys.
async function pairWithoutBuild(t) {
  const id = randomUUID();
  const declared = {...declaration,originVar:'AUTH_ORIGIN',publicOriginSetting:'PUBLIC_ORIGIN',
    secrets:[{binding:'RER_OWNER_CLAIM_INSTALLATION_ID',environment:'RER_OWNER_CLAIM_INSTALLATION_ID',optional:true}]};
  const {args,state,accountId,token,fail} = await setup(t,declared,{maxRequests:Infinity});
  const root = dirname(args.statePath);
  const custom = 'https://app.example.test';
  // The original installer stored the ID as a secret. Neither its name nor its redacted value proves an ID.
  await ownerDeploy({...args,plan:ownerPlan(args.target,declared,args.artifact,{env:{PUBLIC_ORIGIN:custom}}),
    env:{RER_OWNER_CLAIM_INSTALLATION_ID:id}});
  await writeFile(join(root,'deploy.json'),JSON.stringify(declared));
  const cliEnv = {CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:token};
  const cliOptions = {cwd:root,fetch:args.fetch,healthOptions:args.healthOptions};
  const cliTarget = ['--declaration','deploy.json','--environment','production','--state',args.statePath];
  const claim = {RER_OWNER_CLAIM_ISSUER:'https://app.runeditrun.test',RER_OWNER_CLAIM_INSTALLATION_ID:id,
    RER_OWNER_CLAIM_APP_ORIGIN:custom,RER_OWNER_CLAIM_PUBLIC_KEYS:'{"k1":{"kty":"EC"}}'};
  const file = fields => {
    const trust = {...claim,...fields};
    return {...trust,RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:trust.RER_OWNER_CLAIM_ISSUER,
      subject:trust.RER_OWNER_CLAIM_INSTALLATION_ID,audience:trust.RER_OWNER_CLAIM_APP_ORIGIN,keys:JSON.parse(trust.RER_OWNER_CLAIM_PUBLIC_KEYS)})};
  };
  const pairing = file({});
  const pair = inputs => ownerCli(['pair',...cliTarget],{...cliEnv,...inputs},cliOptions);
  const refused = async (inputs, reason) => {
    const record = await readFile(args.statePath);
    const writes = state.writes.length;
    await assert.rejects(pair(inputs),reason);
    assert.equal(state.writes.length,writes);
    assert.deepEqual(await readFile(args.statePath),record);
  };
  const {RER_BUSINESS_TRUST,...partial} = pairing;
  const before = {version:state.version.id,uploads:state.writes.filter(write => write.method === 'PUT' && /\/workers\/scripts\/[^/]+$/.test(write.path)).length};
  await assert.rejects(ownerCli(['pair',...cliTarget],{...cliEnv,...partial},cliOptions),/missing-pairing-setting/);
  assert.equal(state.version.id,before.version);

  const initial = await readFile(args.statePath);
  const native = JSON.parse(initial);
  delete native.receipt.config;
  delete native.receipt.origin;
  await writeFile(args.statePath,JSON.stringify(native));
  await writeFile(join(root,'deploy.json'),JSON.stringify(declaration));
  await refused(file({RER_OWNER_CLAIM_APP_ORIGIN:'https://other.fixture-account.workers.dev'}),/pairing-identity-mismatch/);
  await writeFile(args.statePath,initial);
  await writeFile(join(root,'deploy.json'),JSON.stringify(declared));

  await refused(file({RER_OWNER_CLAIM_APP_ORIGIN:args.target.origin}),/pairing-identity-mismatch/);
  await refused({...pairing,RER_OWNER_CLAIM_INSTALLATION_ID:randomUUID()},/pairing-trust-identity-mismatch/);
  const fetch = async (input, init) => {
    const response = await args.fetch(input, init);
    const url = new URL(input);
    if (init?.method === 'POST' && url.pathname.endsWith('/versions') && response.ok) {
      const {result:{id}} = await response.clone().json();
      fail('GET',new RegExp(`/versions/${id}$`),{status:404,errors:[{code:10007,message:'This Worker does not exist'}]});
    }
    return response;
  };
  await ownerCli(['pair',...cliTarget],{...cliEnv,...pairing},{...cliOptions,fetch});
  // One new version of the same code: the five as variables, every other binding kept, no script upload.
  assert.notEqual(state.version.id,before.version);
  assert.deepEqual(state.content.get(state.version.id),state.content.get(before.version));
  assert.equal(state.writes.filter(write => write.method === 'PUT' && /\/workers\/scripts\/[^/]+$/.test(write.path)).length,before.uploads);
  for (const [name,text] of Object.entries(pairing)) assert.deepEqual(state.version.resources.bindings.filter(row => row.name === name),[{name,type:'plain_text',text}]);
  assert.ok(state.version.resources.bindings.some(row => row.name === 'FILES' && row.type === 'r2_bucket'));
  // The tool moves to another address of its Worker and back. Only its own deploy names the address: until then the new pairing is refused.
  let held = pairing;
  for (const origin of [args.target.origin,custom]) {
    const moved = file({RER_OWNER_CLAIM_APP_ORIGIN:origin});
    await refused(moved,/pairing-identity-mismatch/);
    const again = change(args), env = {...held,...origin === custom && {PUBLIC_ORIGIN:custom}};
    await ownerDeploy({...again,plan:ownerPlan(args.target,declared,again.artifact,{env}),env});
    await refused(file({RER_OWNER_CLAIM_APP_ORIGIN:'https://stranger.example.test'}),/pairing-identity-mismatch/);
    await refused(file({RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_INSTALLATION_ID:randomUUID()}),/pairing-identity-mismatch/);
    await pair(moved);
    held = moved;
    // The file of the address the tool left would cut it off.
    const later = change(args), left = {...pairing,...origin === custom ? file({RER_OWNER_CLAIM_APP_ORIGIN:args.target.origin}) : {},...origin === custom && {PUBLIC_ORIGIN:custom}};
    await assert.rejects(ownerDeploy({...later,plan:ownerPlan(args.target,declared,later.artifact,{env:left}),env:left}),/an address this tool has left/);
    for (const [name,text] of Object.entries(moved)) assert.deepEqual(state.version.resources.bindings.filter(row => row.name === name),[{name,type:'plain_text',text}]);
  }
  const {receipt} = JSON.parse(await readFile(args.statePath,'utf8'));
  assert.equal(receipt.provider.versionId,state.version.id);
  assert.deepEqual(Object.fromEntries(Object.keys(pairing).map(name => [name,receipt.config.vars[name]])),pairing);
  assert.equal(receipt.configSha256,hash(receipt.config));

  await refused(file({RER_OWNER_CLAIM_INSTALLATION_ID:randomUUID()}),/pairing-identity-mismatch/);
  await refused(file({RER_OWNER_CLAIM_ISSUER:'https://another.example.test'}),/pairing-identity-mismatch/);
  // The next ordinary deploy is given no pairing: it recognises the paired version as its own and keeps the tool on its business.
  const inputs = {PUBLIC_ORIGIN:custom};
  const next = change(args);
  await ownerDeploy({...next,plan:ownerPlan(args.target,declared,next.artifact,{env:inputs}),env:inputs});
  for (const [name,text] of Object.entries(pairing)) assert.deepEqual(state.version.resources.bindings.filter(row => row.name === name),[{name,type:'plain_text',text}]);
  // --unpair where rer cannot see that the owner has a way in without the Business changes nothing.
  const kept = [await readFile(args.statePath),state.version.id,state.writes.length];
  await assert.rejects(ownerCli(['unpair',...cliTarget],cliEnv,cliOptions),/owner-signin-unsupported/);
  assert.deepEqual([await readFile(args.statePath),state.version.id,state.writes.length],kept);
  // Pairing again changes the import switch with it only when the caller names one.
  const servingDoor = () => state.version.resources.bindings.filter(({name}) => name === 'RER_IMPORT_DOOR').map(({type,text}) => [type,text]);
  await pair({...pairing,RER_IMPORT_DOOR:'off'});
  assert.deepEqual(servingDoor(),[['plain_text','off']]);
  await pair(pairing);
  assert.deepEqual(servingDoor(),[['plain_text','off']]);

  // A native receipt can lack config, leaving only the serving version's public ID and custom origin.
  const saved = JSON.parse(await readFile(args.statePath));
  delete saved.receipt.config;
  await writeFile(args.statePath,JSON.stringify(saved));
  await refused(file({RER_OWNER_CLAIM_INSTALLATION_ID:randomUUID()}),/pairing-identity-mismatch/);
  await pair(file({RER_OWNER_CLAIM_PUBLIC_KEYS:'{"replacement":{"kty":"EC"}}'}));
}
