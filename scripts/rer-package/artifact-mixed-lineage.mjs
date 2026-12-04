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
 await apply(indexed,'alpha',false);
 const second=await apply(indexed,'bravo',true);
 const third=await apply(legacy,'charlie',true);
 const fourth=await apply(indexed,'delta',true);
 for (const [planId,previous,ids] of [[fourth,third,['alpha','bravo','charlie','delta']],[third,second,['alpha','bravo','charlie']]]) {
  const report=await call(indexed,'reconcile',{planId});
  assert.equal(report.ok,true);
  assert.deepEqual(report.sourceIds.map(r=>r.sourceId).sort(),ids);
  assert.equal((await call(indexed,'undo',{planId})).job.state,'undone');
  assert.deepEqual({...native.prepare('SELECT head_id,record_head FROM ik_door_namespaces WHERE namespace=?').get(options.namespace)},
   {head_id:previous,record_head:previous});
 }
 const restored=await call(indexed,'reconcile',{planId:second});
 assert.equal(restored.ok,true);
 assert.deepEqual(restored.sourceIds.map(r=>r.sourceId).sort(),['alpha','bravo']);
}
