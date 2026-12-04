export const worker = 'fixture-production';
const name = worker + '-cache';
export const kvId = 'a'.repeat(32);
const namespaceId = 'b'.repeat(32);
const dbId = '00000000-0000-4000-8000-000000000001';
const namespace = {script:worker, class:'Counter', id:namespaceId};
export const kv = '/storage/kv/namespaces';
const namespaces = '/workers/durable_objects/namespaces';

export const cases = [
 ...[[], [{name:'saved'}]].map(keys => ({
  label:keys.length ? 'pending KV with data' : 'empty pending KV', reason:'uncertain-resource-unverifiable',
  prepare(state, owned) { owned.kv[name] = {status:'pending'}; state.kv.push({id:kvId, title:name, keys}); },
 })),
 ...[false, true].map(hasTables => ({
  label:hasTables ? 'pending D1 with data' : 'empty pending D1', reason:'uncertain-resource-unverifiable',
  prepare(state, owned, provider) {
   provider.foreign.d1(name);
   if (hasTables) state.databases[0].db.exec('CREATE TABLE keep_me (id INTEGER)');
   owned.d1[name] = {status:'pending'};
  },
 })),
 {label:'confirmed Worker with its recorded deployment still requires a named delete',
  reason:'unconditional-removal-unsupported', preview:[{kind:'worker', name:worker, status:'unsupported'}],
  prepare(state, owned) {
   owned.worker = {status:'created'};
   state.settings = {bindings:[]};
   state.version = {id:dbId, resources:{script:{etag:'fixture'}}};
   const deploymentId = '00000000-0000-4000-8000-000000000002';
   state.deployments = [{id:deploymentId, versions:[{version_id:dbId, percentage:100}]}];
   return {provider:{deploymentId, versionId:dbId, etag:'fixture'}};
  }},
 {label:'confirmed R2 bucket with objects still requires a named purge',
  reason:'unconditional-removal-unsupported', preview:[{kind:'r2', name, status:'unsupported'}],
  prepare(state, owned, provider) {
   provider.foreign.r2(name);
   owned.r2[name] = {status:'created', id:state.buckets[0].creation_date};
   state.objects.set(name, new Map([['fixture', 'keep']]));
  }},
 {label:'live receipt-only R2 bucket', reason:'unrecorded-resource', receipt:{resources:{r2:[{name:'already-absent'}, {name}]}},
  prepare(_state, _owned, provider) { provider.foreign.r2(name); }},
 {label:'receipt-only R2 name still present at readback', reason:'unrecorded-resource',
  receipt:{resources:{r2:[{name:'already-absent'}, {name}]}}, path:'/r2/buckets', finalOnly:true,
  prepare(_state, _owned, provider) { provider.foreign.r2(name); },
  page:({read, state}) => ({result:{buckets:read === 1 ? [] : state.buckets}})},
 {label:'second selected queue has an incomplete consumer list', reason:'provider-incomplete-pagination',
  path:'/queues/' + namespaceId + '/consumers',
  prepare(state, owned) {
   for (const id of [kvId, namespaceId]) {
    const queue = name + '-' + id[0];
    owned.queues[queue] = {status:'created', id};
    state.queues.push({queue_name:queue, queue_id:id, consumers:[{consumer_id:id}]});
   }
  },
  page:() => ({result:[{consumer_id:namespaceId}], result_info:{page:1, per_page:1, count:1}})},
 {label:'successful Worker settings reply lacks the settings', reason:'invalid-worker-settings',
  path:'/workers/scripts/' + worker + '/settings',
  prepare(_state, owned) { owned.worker = {status:'created'}; },
  page:() => ({result:null})},
 {label:'residual namespace lacks its script', reason:'invalid-durable-object-identity', path:namespaces,
  prepare(state, owned) { owned.worker = {status:'created'}; state.namespaces.push(namespace); },
  page:() => ({result:[{class:namespace.class, id:namespaceId}]})},
 {label:'namespace script missing only during final readback', reason:'invalid-durable-object-identity', path:namespaces, finalOnly:true,
  prepare(state, owned) { owned.worker = {status:'created'}; state.namespaces.push(namespace); },
  page:({read}) => ({result:read === 1 ? [] : [{id:namespaceId, class:namespace.class}]})},
 {label:'recorded namespace ID belongs to a different script', reason:'owned-resource-replaced', receipt:{durableObjects:[{id:namespaceId}]},
  prepare(state, owned) { owned.worker = {status:'created'}; state.namespaces.push({...namespace, script:'other'}); }},
 {label:'duplicate namespace ID hides the residual', reason:'provider-duplicate-list-identity', path:namespaces,
  prepare(state, owned) { owned.worker = {status:'created'}; state.namespaces.push(namespace); },
  page:({page}) => ({result:[{id:kvId, script:'other', class:'Foreign' + page}], result_info:{page, per_page:1, count:1, total_count:2, total_pages:2}})},
 {label:'full D1 page lacks completion evidence', reason:'provider-incomplete-pagination', path:'/d1/database',
  prepare(_state, owned, provider) {
   provider.foreign.d1(name);
   owned.d1[name] = {status:'created', id:provider.state.databases[0].uuid};
  },
  page:() => ({result:[{name:'other', uuid:dbId}], result_info:{page:1, per_page:1, count:1}})},
 {label:'KV row lacks its title', reason:'invalid-kv-identity', path:kv,
  prepare(state, owned) { owned.kv[name] = {status:'created', id:kvId}; state.kv.push({id:kvId}); }},
 {label:'pending KV title belongs to a replacement ID', reason:'owned-resource-replaced', receipt:{resources:{kv:[{name, id:namespaceId}]}},
  prepare(state, owned) { owned.kv[name] = {status:'pending'}; state.kv.push({id:kvId, title:name}); }},
 {label:'partial ownership map lacks a live receipt ID', reason:'unrecorded-resource', receipt:{resources:{kv:[{name, id:kvId}]}},
  prepare(state, owned) { owned.worker = {status:'created'}; state.kv.push({id:kvId, title:'current-title'}); }},
 {label:'KV absent at preflight and unconfirmed at readback', reason:'invalid-kv-identity', path:kv, finalOnly:true,
  prepare(state, owned) { owned.kv[name] = {status:'created', id:kvId}; state.kv.push({id:kvId, title:name}); },
  page:({read}) => ({result:read === 1 ? [] : [{id:kvId}]})},
 {label:'renamed KV survives a refused delete', reason:'403', renamed:true,
  receipt:{resources:{r2:[{name:'already-absent'}]}}, preview:[{kind:'kv', name:'current-title', id:kvId}],
  prepare(state, owned, provider) {
   owned.kv[name] = {status:'created', id:kvId};
   state.kv.push({id:kvId, title:'current-title'});
   provider.fail('DELETE', new RegExp(kvId + '$'), {status:403});
  }},
];
