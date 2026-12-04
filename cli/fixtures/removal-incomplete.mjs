import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

// Replace only the provider's list reply. Its fixture still authenticates and
// records every request, including requests for continuation pages.
export async function checkIncompleteInventory(t, f, output, progress, {record, bytes, unchanged, worker}) {
 const {state} = f.provider;
 const namespaces = '/workers/durable_objects/namespaces', d1 = '/d1/database';
 let path, reply;
 const fetch = t.mock.method(globalThis, 'fetch', async (input, init) => {
  const response = await f.provider.fetch(input, init);
  const url = new URL(input);
  if (!url.pathname.endsWith(path) || init.method !== 'GET') return response;
  const body = await response.json();
  return Response.json({...body, ...reply(url.searchParams, body)});
 });
 const preview = async (code, expectedBytes = bytes) => {
  const start = state.calls.length;
  output.length = progress.length = 0;
  assert.equal(await f.run('--remove', '--dry-run'), code, output.join('') + progress.join(''));
  assert.ok(state.calls.slice(start).every(call => call.method === 'GET'));
  assert.deepEqual(await readFile(record), expectedBytes);
  await unchanged();
  return output.join('');
 };
 const refused = async (reason, expectedBytes) => {
  const result = await preview(1, expectedBytes);
  assert.ok(result.includes('could not verify the complete inventory') && result.includes(reason), result);
  assert.doesNotMatch(result + progress.join(''), /"resources":|No recorded resources are still present/);
 };
 try {
  path = namespaces;
  const ours = state.namespaces.find(row => row.script === worker);
  const other = state.namespaces.find(row => row.script !== worker);
  reply = () => ({result:[other], result_info:{page:1, per_page:1, count:1}});
  await refused('provider-incomplete-pagination');
  for (const mode of ['page', 'cursor']) {
   reply = params => {
    const second = mode === 'page' ? params.get('page') === '2' : params.get('cursor') === 'next';
    const continuation = mode === 'page' ? {total_pages:2} : second ? {cursor:''} : {cursor:'next'};
    return {result:[second ? ours : other], result_info:{page:second ? 2 : 1, per_page:1, count:1, ...continuation}};
   };
   const result = JSON.parse((await preview(0)).trim().split('\n').at(-1));
   assert.deepEqual(result.resources.filter(row => row.kind === 'durable-object'),
    [{kind:'durable-object', name:ours.class, id:ours.id, status:'residual'}]);
  }

  path = d1;
  for (const field of ['name', 'uuid']) {
   reply = (_params, {result}) => {
    delete result[0][field];
    return {result};
   };
   await refused('invalid-d1-identity');
  }
  // Missing IDs on both sides must never count as an identity match.
  const partial = JSON.parse(bytes);
  delete partial.owned.d1[state.databases[0].name].id;
  const partialBytes = Buffer.from(JSON.stringify(partial));
  await writeFile(record, partialBytes);
  await refused('invalid-d1-identity', partialBytes);
  // Even an empty live list cannot repair an incomplete creation record.
  reply = () => ({result:[], result_info:{page:1, total_count:0, total_pages:1}});
  await refused('invalid-d1-identity', partialBytes);
 } finally {
  fetch.mock.restore();
  await writeFile(record, bytes);
 }
}
