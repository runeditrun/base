import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { copyFile } from 'node:fs/promises';
import { DatabaseSync } from '../../container/adapters/d1-sqlite.mjs';
import { installationKeyId } from '../../dependencies/sealing.mjs';
import { ownerDeploy } from '../owner.mjs';
import { ownerSecret } from '../owner-secret.mjs';
import { ownerRekey } from '../owner-rekey.mjs';
import { rotateInstallationKey, reopenInstallationKey } from '../../../cli/deploy-installation-key.mjs';
import { savedSecrets, saveSecrets } from '../../../cli/deploy-secrets.mjs';
import { openInstallationValue, sealInstallationValue } from '../../dependencies/installation-seals/index.mjs';
import { installationSchema, sealedPortability } from './installation-rotation-portability.mjs';

import { captureInterruptedArchive, interruptedRestore } from './installation-rotation-archive.mjs';

export async function installationRotation(t, setup, base) {
 const current = 'INSTALLATION_KEY', previous = 'INSTALLATION_KEY_PREVIOUS';
 const store = {table:'enrollments',id:'person',column:'sealed',domain:'fixture-factor'};
 const declaration = {...base,d1:[{binding:'DB'}],installationSeals:[store],
  secrets:[{binding:current,environment:current},{binding:previous,environment:previous,optional:true}]};
 const {args,state} = await setup(t,declaration,{maxRequests:Infinity});
 const old = randomBytes(32).toString('hex'), next = randomBytes(32).toString('hex');
 await ownerDeploy({...args,env:{[current]:old}});
 const root = dirname(args.statePath);
 await saveSecrets(root,'production',{[current]:old});
 const sqlite = state.databases[0].db;
 await installationSchema(sqlite);
 const read = person => sqlite.prepare('SELECT sealed FROM enrollments WHERE person=?').get(person).sealed;
 const people = Array.from({length:65},(_,i)=>'person-'+String(i).padStart(2,'0'));
 for (const person of people) {
  const tagged = await sealInstallationValue({[current]:old},store.domain,person,'fixture-'+person);
  sqlite.prepare('INSERT INTO enrollments VALUES(?,?,17)').run(person,tagged.split('.').slice(0,2).join('.'));
 }
 const before = read(people[0]);
 const snapshot = join(root,'prior.sqlite');
 sqlite.prepare('VACUUM INTO ?').run(snapshot);
 await copyFile(snapshot,join(root,'before-rotation.sqlite'));
 let fault, interruptedArchive, drops = 0;
 const api = {...args.api, async request(path, options) {
  const updates = options?.body?.batch?.some(s=>s.sql.startsWith('UPDATE "enrollments"'));
  if (updates && fault === 'ignored-write') return options.body.batch.map(()=>({success:true,results:[]}));
  const result = await args.api.request(path,options);
  if (updates && fault === 'lost-reply') throw Error('fixture lost response after commit');
  return result;
 }};
 const owner = async (cmd, flags, env, options) => {
  if (cmd === 'rekey') {
   const selected = fault === 'omitted-store' ? {...declaration, installationSeals:[]} : declaration;
   const result = await ownerRekey({...args,api,declaration:selected,env,notice(){}});
   if (fault === 'different-store') return {...result,verifiedSealedColumns:['other:column:id:domain']};
   if (fault === 'changed-receipt') return {...result,provider:{...result.provider,etag:'stale'}};
   return fault === 'lost-verification' ? {ok:true} : result;
  }
  assert.equal(cmd,'secret');
  const removing = flags.includes('--unset');
  const result = await ownerSecret({...args,expectedProvider:options?.expectedProvider,changes:removing ? [{binding:previous}] :
   [current,previous].map(binding=>({binding,value:env[binding]}))});
  if (removing) drops++;
  return result;
 };
 const rotate = () => rotateInstallationKey({root,environment:'production',declaration,env:{[current]:next},
  owner,report(){},addSecrets(){}});
 for (fault of ['ignored-write','lost-reply','omitted-store','lost-verification','different-store','changed-receipt']) {
  await assert.rejects(rotate(),/rekey-failed|readback is incomplete|owned-resource-replaced|registered-installation-seal-missing/);
  assert.equal(drops,0);
  assert.ok((await savedSecrets(root,'production'))[previous] === old);
  assert.ok(state.settings.bindings.some(b=>b.name===previous));
  for (const person of people) assert.ok(await openInstallationValue({[current]:next,[previous]:old},store.domain,person,read(person)) === 'fixture-'+person);
  if (fault === 'lost-reply') {
   assert.equal(read(people[0]).split('.').length,3);
   assert.equal(read(people.at(-1)).split('.').length,2);
   assert.equal(sqlite.prepare('SELECT verified_kid FROM rer_installation_sealed_columns').get().verified_kid,null);
   interruptedArchive = await captureInterruptedArchive(sqlite, root);
  }
 }
 fault = undefined;
 await rotate();
 assert.equal(drops,1);
 assert.equal((await savedSecrets(root,'production'))[previous],undefined);
 assert.ok(!state.settings.bindings.some(b=>b.name===previous));
 for (const person of people) assert.ok(await openInstallationValue({[current]:next},store.domain,person,read(person)) === 'fixture-'+person);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM enrollments WHERE used_step=17').get().n,people.length);
 assert.throws(()=>sqlite.prepare('UPDATE enrollments SET sealed=? WHERE person=?').run(before,people[0]),/installation-seal-write-refused/);
 const oldTagged = await sealInstallationValue({[current]:old},store.domain,people[0],'fixture');
 assert.throws(()=>sqlite.prepare('UPDATE enrollments SET sealed=? WHERE person=?').run(oldTagged,people[0]),/installation-seal-write-refused/);

 await interruptedRestore(t,{setup,declaration,archive:interruptedArchive,sourceRoot:root,store,people,old,next,schema:installationSchema});

 // Put back a complete older D1 snapshot, then use the custody-bound reopen door.
 sqlite.close();
 const restored = state.databases[0].db = new DatabaseSync(snapshot);
 await reopenInstallationKey({root,environment:'production',declaration,env:{},owner,
  kid:await installationKeyId(old),report(){},addSecrets(){}});
 assert.equal(drops,2);
 const restoredRow = restored.prepare('SELECT sealed,used_step FROM enrollments WHERE person=?').get(people[0]);
 assert.equal(restoredRow.used_step,17);
 assert.ok(await openInstallationValue({[current]:next},store.domain,people[0],restoredRow.sealed) === 'fixture-'+people[0]);
 await sealedPortability(t,{root,state,owner,declaration,store,people,old,next,snapshot,interruptedArchive,
  setFault:value => { fault = value; },drops:() => drops});
}
