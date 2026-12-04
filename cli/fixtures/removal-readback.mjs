import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deployProviderFixture } from './deploy-provider.mjs';

const worker = 'fixture-production', name = worker + '-cache';
const kvId = 'a'.repeat(32), namespaceId = 'b'.repeat(32);
const dbId = '00000000-0000-4000-8000-000000000001';
const namespace = {script:worker, class:'Counter', id:namespaceId};
const kv = '/storage/kv/namespaces', namespaces = '/workers/durable_objects/namespaces';

const cases = [
 {label:'pending KV key pages disagree', reason:'provider-incomplete-pagination', path:kv + '/' + kvId + '/keys',
  prepare(state, owned) {
   owned.kv[name] = {status:'pending'};
   state.kv.push({id:kvId, title:name, keys:[{name:'saved'}]});
  },
  page:({page}) => ({result:[], result_info:{page, total_pages:page === 1 ? 3 : 1}})},
 {label:'pending KV gains a key after preflight', reason:'uncertain-resource-not-empty', finalOnly:true, pendingId:true,
  path:kv + '/' + kvId + '/keys',
  prepare(state, owned) { owned.kv[name] = {status:'pending'}; state.kv.push({id:kvId, title:name}); },
  page:({read, state}) => {
   if (read > 1) state.kv[0].keys = [{name:'saved'}];
   return {result:state.kv[0].keys ?? []};
  }},
 {label:'successful Worker settings reply lacks the settings', reason:'invalid-worker-settings',
  path:'/workers/scripts/' + worker + '/settings',
  prepare(_state, owned) { owned.worker = {status:'created'}; },
  page:() => ({result:null})},
 {label:'residual namespace lacks its script', reason:'invalid-durable-object-identity', path:namespaces,
  prepare(state, owned) { owned.worker = {status:'created'}; state.namespaces.push(namespace); },
  page:() => ({result:[{class:namespace.class, id:namespaceId}]})},
 {label:'namespace script missing only during final readback', reason:'invalid-durable-object-identity', path:namespaces, finalOnly:true,
  prepare(state, owned) { owned.worker = {status:'created'}; state.namespaces.push(namespace); },
  page:({read}) => ({result:read === 1 ? [namespace] : [{id:namespaceId, class:namespace.class}]})},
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
  prepare(state, owned, provider) {
   owned.kv[name] = {status:'created', id:kvId};
   state.kv.push({id:kvId, title:'current-title'});
   provider.fail('DELETE', new RegExp(kvId + '$'), {status:403});
  }},
];

export async function checkRemovalReadback(t, cli) {
 for (const scenario of cases) for (const preview of scenario.finalOnly ? [false] : [true, false]) {
  await t.test(scenario.label + (preview ? ' (preview)' : ' (remove)'), async t => {
   const f = await deployProviderFixture(t, {}, cli);
   const {state} = f.provider;
   const owned = {worker:null, kv:{}, d1:{}, r2:{}, queues:{}};
   scenario.prepare(state, owned, f.provider);
   const record = {version:1, kind:'rer-deploy-owner-state', project:'tests/fixture', environment:'production',
    accountId:f.provider.accountId, worker, owned, receipt:scenario.receipt ?? {durableObjects:[]}};
   const dir = join(f.root, '.rer/deploy'), file = join(dir, 'production.json');
   await mkdir(dir, {recursive:true});
   const bytes = JSON.stringify(record);
   await writeFile(file, bytes);
   let reads = 0;
   if (scenario.page) t.mock.method(globalThis, 'fetch', async (input, init) => {
    const response = await f.provider.fetch(input, init), url = new URL(input);
    if (init.method !== 'GET' || !url.pathname.endsWith(scenario.path)) return response;
    const page = Number(url.searchParams.get('page') ?? 1);
    return Response.json({success:true, ...scenario.page({page, read:++reads, state})});
   });
   const output = [];
   t.mock.method(process.stdout, 'write', chunk => { output.push(String(chunk)); return true; });
   t.mock.method(process.stderr, 'write', () => true);
   const code = await f.run('--remove', ...(preview ? ['--dry-run'] : []));
   if (preview && scenario.renamed) {
    assert.equal(code, 0, output.join(''));
    const result = JSON.parse(output.join('').trim().split('\n').at(-1));
    assert.deepEqual(result.resources, [{kind:'kv', name:'current-title', id:kvId}]);
   } else {
    assert.equal(code, 1, scenario.label);
    assert.ok(output.join('').includes(scenario.reason), output.join(''));
    assert.doesNotMatch(output.join(''), /No recorded resources are still present|confirmed empty/);
   }
   if (scenario.pendingId) {
    const expected = JSON.parse(bytes);
    expected.owned.kv[name].id = kvId;
    assert.deepEqual(JSON.parse(await readFile(file)), expected);
   } else assert.equal(await readFile(file, 'utf8'), bytes, 'the full removal record is retained');
   if (scenario.finalOnly) assert.equal(reads, 2);
   if (!preview && scenario.renamed) assert.ok(state.calls.some(call => call.method === 'DELETE' && call.path === kv + '/' + kvId));
   else assert.ok(state.calls.every(call => call.method === 'GET'));
   assert.equal(state.writes.length, 0);
   assert.ok(state.calls.length > 0);
   if (scenario.renamed && !preview) {
    assert.ok(state.kv.some(row => row.id === kvId));
    assert.equal(await f.run('--remove'), 0, output.join(''));
    assert.equal(state.kv.length, 0);
    await assert.rejects(readFile(file), {code:'ENOENT'});
   }
  });
 }
}
