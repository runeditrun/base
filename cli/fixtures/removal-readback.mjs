import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deployProviderFixture } from './deploy-provider.mjs';
import { cases, worker, kvId, kv } from './removal-cases.mjs';
import { cursorCases } from './removal-cursors.mjs';
import { checkQueueGrants } from './removal-grants.mjs';

export async function checkRemovalReadback(t, cli) {
 await t.test('queue grants use confirmed IDs in the selected record', t => checkQueueGrants(t, cli));
 for (const scenario of [...cases, ...cursorCases]) for (const preview of scenario.finalOnly ? [false] : [true, false]) {
  await t.test(scenario.label + (preview ? ' (preview)' : ' (remove)'), async t => {
   const f = await deployProviderFixture(t, {}, cli);
   const {state} = f.provider;
   const owned = {worker:null, kv:{}, d1:{}, r2:{}, queues:{}};
   const receipt = scenario.prepare(state, owned, f.provider) ?? scenario.receipt ?? {durableObjects:[]};
   const record = {version:1, kind:'rer-deploy-owner-state', project:'tests/fixture', environment:'production',
    accountId:f.provider.accountId, worker, owned, receipt};
   const dir = join(f.root, '.rer/deploy'), file = join(dir, 'adapter.json');
   await mkdir(dir, {recursive:true});
   const bytes = JSON.stringify(record);
   await writeFile(file, bytes);
   const custody = [
    [join(dir, 'production.hook.json'), '{"state":".rer/deploy/adapter.json"}\n'],
    [join(dir, 'production.mail.json'), '{"businessId":"fixture"}\n'],
    [join(dir, 'production.secrets.env'), '# synthetic custody\nRETAINED=fixture\n'],
   ];
   for (const [path, content] of custody) await writeFile(path, content, {mode:0o600});
   let reads = 0, writeAttempts = 0, complete = false;
   const cursorSizes = [];
   if (scenario.page) t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (init.method !== 'GET') {
     writeAttempts++;
     return Response.json({success:false}, {status:405});
    }
    const response = await f.provider.fetch(input, init), url = new URL(input);
    if (!url.pathname.endsWith(scenario.path)) return response;
    const params = url.searchParams;
    const page = Number(params.get('page') ?? 1);
    if (params.has('cursor')) cursorSizes.push(params.get('per_page'));
    return Response.json({success:true, ...scenario.page({page, read:++reads, params, state, complete})});
   });
   const output = [];
   t.mock.method(process.stdout, 'write', chunk => { output.push(String(chunk)); return true; });
   t.mock.method(process.stderr, 'write', () => true);
   const code = await f.run('--remove', ...(preview ? ['--dry-run'] : []));
   if (preview && scenario.preview) {
    assert.equal(code, 0, output.join(''));
    const result = JSON.parse(output.join('').trim().split('\n').at(-1));
    assert.deepEqual(result.resources, scenario.preview);
   } else {
    assert.equal(code, 1, output.join(''));
    assert.ok(output.join('').includes(scenario.reason), output.join(''));
    assert.doesNotMatch(output.join(''), /No recorded resources are still present|confirmed empty/);
   }
   assert.equal(await readFile(file, 'utf8'), bytes, 'the full removal record is retained');
   for (const [path, content] of custody) assert.equal(await readFile(path, 'utf8'), content);
   if (scenario.cursorPages) {
    assert.equal(reads, scenario.finalOnly ? 3 : 2);
    assert.deepEqual(cursorSizes, ['1']);
    if (!preview) {
     // Retry from the preserved pointer. Each scan now has an explicit end.
     complete = true;
     assert.equal(await f.run('--remove'), 0, output.join(''));
     assert.deepEqual(cursorSizes, ['1', '1', '1']);
     for (const path of [file, ...custody.map(([path]) => path)]) await assert.rejects(readFile(path), {code:'ENOENT'});
    }
   } else if (scenario.finalOnly) assert.equal(reads, 2);
   assert.equal(writeAttempts, 0);
   if (!preview && scenario.renamed) assert.ok(state.calls.some(call => call.method === 'DELETE' && call.path === kv + '/' + kvId));
   else assert.ok(state.calls.every(call => call.method === 'GET'));
   assert.equal(state.writes.length, 0);
   assert.ok(state.calls.length > 0);
   if (scenario.renamed && !preview) {
    assert.match(output.join(''), /Workers Scripts: Read, Workers R2 Storage: Read, Workers KV Storage: Edit/);
    assert.ok(state.kv.some(row => row.id === kvId));
    const start = state.calls.length;
    assert.equal(await f.run('--remove'), 0, output.join(''));
    assert.equal(state.calls.slice(start).filter(call => call.method === 'GET' && call.path === '/r2/buckets').length, 2);
    assert.equal(state.kv.length, 0);
    for (const path of [file, ...custody.map(([path]) => path)]) await assert.rejects(readFile(path), {code:'ENOENT'});
   }
  });
 }
}
