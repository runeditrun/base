import assert from 'node:assert/strict';

export async function mixedLineage(door,options,native) {
 const indexed=door.createImportOperatorHandler({...options,indexedLineage:true});
 const legacy=door.createImportOperatorHandler(options);
 await options.database.batch(door.importDoorRecordSchema.map(query=>options.database.prepare(query)));
 async function call(handler,action,body,headers={}) {
  const response=await handler(new Request(options.appOrigin+'/api/operator/import/'+action,{
   method:'POST',headers:{Origin:options.appOrigin,Cookie:'release-owner','Content-Type':'application/json',...headers},
   body:JSON.stringify(body),
  }));
  return {status:response.status,...await response.json()};
 }
 async function apply(handler,id,catchup) {
  const upload=await call(handler,'uploads',[{id,name:id}],{'Content-Type':'application/octet-stream','X-Import-Format':'json','X-Import-Name':id});
  assert.equal(upload.status,200);
  const plan=await call(handler,'plan',{uploadId:upload.uploadId,catchup});
  assert.equal(plan.status,200);
  const input={planId:plan.planId,reviewedFingerprint:plan.fingerprint};
  const job=await call(handler,'apply',input);
  assert.equal(job.status,200);
  assert.equal((job.job.state==='queued'?await call(handler,'apply',input):job).job.state,'completed');
  return plan.planId;
 }
 // Exercise the old writer between indexed generations, including a later
 // indexed plan based on a legacy head and two successive Undo operations.
 const first=await apply(indexed,'alpha',false);
 const second=await apply(indexed,'bravo',true);
 const third=await apply(legacy,'charlie',true);
 const fourth=await apply(indexed,'delta',true);
 const input={planId:fourth};
 const heads=()=>({...native.prepare('SELECT head_id,record_head FROM ik_door_namespaces WHERE namespace=?').get(options.namespace)});
 const before=heads();
 // Same rows and keys, but the materialized projection has lost a target.
 const inherited=native.prepare('SELECT body FROM ik_door_records WHERE plan_id=?').get(first);
 native.prepare("UPDATE ik_door_records SET body=json_set(body,'$.targets',json('[]')) WHERE plan_id=?").run(first);
 for(const action of ['reconcile','undo']) {
  const response=await call(indexed,action,input);
  assert.deepEqual([response.status,response.error],[409,'import_lineage_incomplete']);
 }
 assert.deepEqual(heads(),before);
 native.prepare('UPDATE ik_door_records SET body=? WHERE plan_id=?').run(inherited.body,first);
 const chunk=native.prepare('SELECT body FROM ik_door_plan_chunks WHERE plan_id=? AND ordinal=0').get(third);
 native.prepare("UPDATE ik_door_plan_chunks SET body=body||' ' WHERE plan_id=? AND ordinal=0").run(third);
 const refused=await call(indexed,'undo',input);
 assert.deepEqual([refused.status,refused.error],[409,'plan_custody_mismatch']);
 assert.deepEqual(heads(),before);
 assert.equal(native.prepare('SELECT state FROM ik_jobs WHERE operation_key=?').get('door:'+fourth).state,'completed');
 native.prepare('UPDATE ik_door_plan_chunks SET body=? WHERE plan_id=? AND ordinal=0').run(chunk.body,third);
 for (const [planId,previous,ids] of [[fourth,third,['alpha','bravo','charlie','delta']],[third,second,['alpha','bravo','charlie']]]) {
  const report=await call(indexed,'reconcile',{planId});
  assert.equal(report.ok,true);
  assert.deepEqual(report.sourceIds.map(r=>r.sourceId).sort(),ids);
  if(planId===fourth) {
   // A failure publishing the terminal head must also abort the native batch.
   const nativeBefore=native.prepare('SELECT * FROM records ORDER BY id').all();
   native.exec("CREATE TRIGGER reject_test_head BEFORE UPDATE OF head_id ON ik_door_namespaces WHEN OLD.head_id IS NOT NEW.head_id BEGIN SELECT RAISE(ABORT,'fixture'); END");
   const failed=await call(indexed,'undo',input);
   assert.equal(failed.status,409);
   assert.deepEqual(heads(),before);
   assert.deepEqual(native.prepare('SELECT * FROM records ORDER BY id').all(),nativeBefore);
   assert.equal(native.prepare('SELECT state FROM ik_jobs WHERE operation_key=?').get('door:'+fourth).state,'undoing');
   native.exec('DROP TRIGGER reject_test_head');
  }
  assert.equal((await call(indexed,'undo',{planId})).job.state,'undone');
  assert.deepEqual({...native.prepare('SELECT head_id,record_head FROM ik_door_namespaces WHERE namespace=?').get(options.namespace)},
   {head_id:previous,record_head:previous});
 }
 const restored=await call(indexed,'reconcile',{planId:second});
 assert.equal(restored.ok,true);
 assert.deepEqual(restored.sourceIds.map(r=>r.sourceId).sort(),['alpha','bravo']);
}
