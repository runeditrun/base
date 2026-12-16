import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { ownerDeploy, ownerDeployHeld, ownerActivateHeld, ownerHealth, ownerPlan } from '../index.mjs';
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
        oldWritersFenced:true, nonServingUpload:true, settled:true, recovery:retained()};
      return {...statement, signature:signature(hold,statement)};
    },
    authorize:approval => signature(activate,approval),
  };
}

export async function heldRepair(t, setup, declaration) {
  const {args,state} = await setup(t,{...declaration,r2:[],d1:[{binding:'DB'}]});
  const sql = 'CREATE TABLE events (id INTEGER PRIMARY KEY)';
  args.artifact.migrations = [{binding:'DB',name:'0001_events.sql',sql,sha256:hash(sql)}];
  args.plan = ownerPlan(args.target,{...declaration,r2:[],d1:[{binding:'DB'}]},args.artifact);
  await ownerDeploy(args);
  const db = state.databases[0].db;
  const schemas = [hash(db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all())];
  const recovery = hash('verified retained copy');
  let expires = false;
  const maintenance = authority({operation:'repair',installation:'fixture',snapshot:hash('backup'),fence:hash('fenced'),recovery,schemas},()=>recovery,()=>expires ? 0 : 10000);
  state.subdomain = false;
  state.schedules = [];
  const writes = state.writes.length;
  const request = {...args,maintenance};
  await assert.rejects(ownerDeploy(request), /use-owner-deploy-held/);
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
}
