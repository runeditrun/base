import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deployProviderFixture } from './deploy-provider.mjs';

export async function checkQueueGrants(t, cli) {
 const f = await deployProviderFixture(t, {}, cli);
 delete process.env.CLOUDFLARE_API_TOKEN;
 const dir = join(f.root, '.rer/deploy'), file = join(dir, 'adapter.json');
 await mkdir(dir, {recursive:true});
 const pointer = join(dir, 'production.hook.json'), target = '{"state":".rer/deploy/adapter.json"}\n';
 await writeFile(pointer, target);
 const id = 'a'.repeat(32), output = [];
 t.mock.method(process.stdout, 'write', chunk => { output.push(String(chunk)); return true; });
 t.mock.method(process.stderr, 'write', () => true);
 for (const [entry, grant] of [
  [undefined, 'Read'], [{status:'pending', id}, 'Read'], [{status:'created'}, 'Read'],
  [{status:'created', id:'invalid'}, 'Read'], [{status:'created', id:'0'.repeat(32)}, 'Read'],
  [{status:'created', id}, 'Edit'],
 ]) {
  const owned = {worker:null, kv:{}, d1:{}, r2:{}, queues: entry ? {jobs:entry} : {}};
  const receipt = {resources:{queues:[{name:'jobs', id}]}};
  const bytes = JSON.stringify({version:1, kind:'rer-deploy-owner-state', owned, receipt});
  await writeFile(file, bytes);
  for (const preview of [true, false]) {
   output.length = 0;
   assert.equal(await f.run('--remove', ...(preview ? ['--dry-run'] : [])), 3, output.join(''));
   const grants = output.join('').match(/Queues: (Edit|Read)/g);
   assert.deepEqual(grants, ['Queues: ' + (preview ? 'Read' : grant)], output.join(''));
   assert.equal(await readFile(file, 'utf8'), bytes);
   assert.equal(await readFile(pointer, 'utf8'), target);
  }
 }
 assert.equal(f.provider.state.calls.length, 0);
}
