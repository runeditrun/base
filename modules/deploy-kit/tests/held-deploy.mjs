import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { heldOwnerKit, ownerDeploy, ownerDeployHeld, ownerActivateHeld, ownerHealth, ownerPlan } from '../index.mjs';
import { ownerSecret } from '../owner-secret.mjs';
import { stable, hash } from '../validation.mjs';

// The external authority is the other network edge. Its two signing keys
// never enter the controller. Each grant covers the actual fresh challenge.
export function authority(evidence, retained, lifetime = () => 10000) {
  const hold = generateKeyPairSync('ed25519'), activate = generateKeyPairSync('ed25519');
  const signature = (key, message) => sign(null, Buffer.from(stable(message)), key.privateKey).toString('base64url');
  return {
    evidence, holdKey:hold.publicKey, activationKey:activate.publicKey,
    attest(challenge) {
      const statement = {challenge, expires:challenge.issued+lifetime(challenge), held:true, snapshotVerified:true, excluded:true,
        oldWritersFenced:true, nonServingUpload:true, settled:challenge.step !== 'poll-migration', recovery:retained()};
      return {...statement, signature:signature(hold,statement)};
    },
    authorize:approval => signature(activate,approval),
  };
}

export async function heldRepair(t, setup, declaration) {
  const declared = {...declaration,r2:[],d1:[{binding:'DB'}],
    secrets:[{binding:'INITIAL',environment:'INITIAL',optional:true}]};
  const {args,state} = await setup(t,declared);
  const sql = 'CREATE TABLE events (id INTEGER PRIMARY KEY)';
  args.artifact.migrations = [{binding:'DB',name:'0001_events.sql',sql,sha256:hash(sql)}];
  args.plan = ownerPlan(args.target,declared,args.artifact);
  args.artifact.assets = [{path:'app.css',sha256:hash('body { }'),base64:Buffer.from('body { }').toString('base64')}];
  await ownerDeploy(args);
  // Retiring an already absent binding must keep this exact build unchanged.
  await ownerSecret({...args,changes:[{binding:'INITIAL'}]});
  const db = state.databases[0].db;
  const schemas = [hash(db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all())];
  const recovery = hash('verified retained copy');
  let expires = false;
  const maintenance = authority({operation:'repair',installation:'fixture',snapshot:hash('backup'),fence:hash('fenced'),recovery,schemas},()=>recovery,()=>expires ? 0 : 10000);
  state.subdomain = false;
  state.schedules = [];
  const writes = state.writes.length;
  maintenance.controllerKit = await heldOwnerKit();
  const {api,target,artifact:original,statePath,fetch} = args;
  const request = {api,target,artifact:original,statePath,fetch,declaration:declared,maintenance};
  await assert.rejects(ownerDeploy({...args,maintenance}), /use-owner-deploy-held/);
  await assert.rejects(ownerDeployHeld({...request,maintenance:{...maintenance,controllerKit:hash('another kit')}}), /held-kit-mismatch/);
  const held = await ownerDeployHeld(request);
  assert.equal(held.candidate.versionId,state.version.id);
  await ownerDeployHeld(request);
  await assert.rejects(ownerDeploy(args), /owner-deployment-held/);
  await assert.rejects(ownerHealth(args), /owner-deployment-held/);
  await assert.rejects(ownerActivateHeld({...request,maintenance:{...maintenance,authorize:()=>''}}));
  expires = true;
  await assert.rejects(ownerActivateHeld(request), /stale-deployment-hold/);
  expires = false;
  assert.equal(state.writes.length,writes);
  const {receipt} = await ownerActivateHeld(request);
  assert.equal(receipt.health.ok,true);
  assert.equal(state.subdomain,true);
  assert.deepEqual(state.schedules.map(row => row.cron),declaration.crons);
  assert.equal(state.versions.length,1);
  assert.equal(state.deployments.length,1);
  await assert.rejects(ownerActivateHeld(request));

  // Stage changed code with its own assets on the same database. The original
  // deployment stays allocated and its triggers stay closed until activation.
  const file = (path,bytes) => ({path,sha256:hash(bytes),base64:Buffer.from(bytes).toString('base64')});
  const artifact = {...args.artifact, modules:[file('index.js','export default {}')], assets:[file('app.css','body{}')]};
  const changed = {...request, artifact,
    maintenance:{...maintenance,evidence:{...maintenance.evidence,operation:'upgrade'}}};
  state.subdomain = false;
  state.schedules = [];
  const staged = await ownerDeployHeld(changed);
  assert.notEqual(staged.candidate.versionId,state.version.id);
  assert.equal(state.deployments.length,1);
  assert.equal(state.subdomain,false);
  assert.deepEqual(state.schedules,[]);
  const activated = await ownerActivateHeld(changed);
  assert.equal(activated.receipt.provider.versionId,staged.candidate.versionId);
  assert(!activated.receipt.secrets.includes('INITIAL'));
  assert.equal(state.deployments.length,2);
}
