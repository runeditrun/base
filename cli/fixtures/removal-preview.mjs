import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isolatedQueue } from './queue.mjs';
import { checkIncompleteInventory } from './removal-incomplete.mjs';

export async function checkRemovalPreview(t, f, output, progress) {
 const {state, foreign} = f.provider;
 const worker = 'fixture-production', record = join(f.root, '.rer/deploy/production.json');
 const bytes = await readFile(record);
 const databases = state.databases.map(({name, uuid}) => ({kind:'d1', name, id:uuid}));
 const [bucket] = state.buckets, [kv] = state.kv, [queue] = state.queues;
 const consumerId = randomUUID().replaceAll('-', ''), namespaceId = randomUUID().replaceAll('-', '');
 state.schedules.push({cron:'* * * * *'});
 state.namespaces.push({script:worker, class:'Counter', id:namespaceId});
 queue.consumers.push({type:'worker', consumer_id:consumerId, script_name:worker});
 state.objects.set(bucket.name, new Map([['test-record', 'content']]));
 foreign.d1('someone-elses-database');
 foreign.r2('someone-elses-bucket');
 foreign.kv('someone-elses-kv');
 foreign.queues('someone-elses-queue');
 const writes = state.writes.length, calls = state.calls.length;
 output.length = progress.length = 0;
 assert.equal(await f.run('--remove', '--dry-run', '--yes'), 0, output.join('') + progress.join(''));
 const preview = JSON.parse(output.join('').trim().split('\n').at(-1));
 assert.equal(preview.dryRun, true);
 assert.deepEqual(preview.resources, [
  {kind:'worker', name:worker}, {kind:'cron', name:'* * * * *'}, {kind:'durable-object', name:'Counter', id:namespaceId},
  ...databases, {kind:'r2', name:bucket.name}, {kind:'kv', name:kv.title, id:kv.id},
  {kind:'queues', name:queue.queue_name, id:queue.queue_id}, {kind:'queue-consumer', name:queue.queue_name, id:consumerId},
 ]);
 for (const {name, id} of databases) assert.ok(progress.join('').includes(`D1 database: ${name} (${id})`));
 assert.ok(state.calls.length > calls && state.calls.slice(calls).every(call => call.method === 'GET'));
 assert.equal(state.writes.length, writes);
 assert.deepEqual(await readFile(record), bytes);
 assert.equal(state.objects.get(bucket.name).size, 1);

 // Losing the script does not establish what happened to its namespaces.
 const settings = state.settings;
 state.settings = null;
 state.namespaces.push({script:worker + '-other', class:'Unrelated', id:randomUUID().replaceAll('-', '')});
 const stranded = join(f.root, '.wrangler/local-setup/run-interrupted/previous.dev.vars');
 const custody = join(f.root, '.rer/deploy/production.secrets.env');
 const recoveryBytes = Buffer.from('LOCAL_SETTING=retained\n');
 const custodyBytes = Buffer.from('# preserve exact formatting\nRETAINED=fixture\n');
 await mkdir(dirname(stranded), {recursive:true});
 await writeFile(stranded, recoveryBytes, {mode:0o600});
 await writeFile(custody, custodyBytes, {mode:0o600});
 const unchanged = async () => {
  assert.deepEqual(await readFile(stranded), recoveryBytes);
  await assert.rejects(access(join(f.root, '.dev.vars')), {code:'ENOENT'});
  assert.deepEqual(await readFile(custody), custodyBytes);
  assert.equal(state.writes.length, writes);
 };
 await checkIncompleteInventory(t, f, output, progress, {record, bytes, unchanged, worker});
 const since = state.calls.length;
 output.length = progress.length = 0;
 assert.equal(await f.run('--remove', '--dry-run'), 0, output.join(''));
 const remaining = JSON.parse(output.join('').trim().split('\n').at(-1)).resources;
 assert.deepEqual(remaining, [{kind:'durable-object', name:'Counter', id:namespaceId, status:'residual'}, ...preview.resources.slice(3)]);
 assert.match(progress.join(''), /Counter.*still listed.*Deletion is unconfirmed/);
 assert.ok(state.calls.slice(since).every(call => call.method === 'GET' && !call.path.endsWith('/schedules')));
 f.provider.fail('GET', /^\/workers\/durable_objects\/namespaces$/, {status:403});
 output.length = progress.length = 0;
 assert.equal(await f.run('--remove', '--dry-run'), 1, output.join(''));
 assert.match(output.join(''), /could not verify the complete inventory.*token-scope-missing-workers/);
 assert.doesNotMatch(output.join('') + progress.join(''), /No recorded resources are still present/);
 await unchanged();
 assert.deepEqual(await readFile(record), bytes);
 // A native adapter's recorded name can differ from the derived Worker.
 const residualOnly = JSON.parse(bytes);
 residualOnly.worker = worker + '-other';
 residualOnly.receipt = null;
 residualOnly.owned = {worker:null, d1:{}, r2:{}, kv:{}, queues:{}};
 const residualBytes = Buffer.from(JSON.stringify(residualOnly));
 await writeFile(record, residualBytes);
 output.length = progress.length = 0;
 assert.equal(await f.run('--remove', '--dry-run'), 0, output.join(''));
 assert.deepEqual(JSON.parse(output.join('').trim().split('\n').at(-1)).resources,
  [{kind:'durable-object', name:'Unrelated', id:state.namespaces.at(-1).id, status:'residual'}]);
 assert.deepEqual(await readFile(record), residualBytes);
 await unchanged();
 state.settings = settings;
 state.namespaces.pop();

 // Run the queue supervisor as a separate public CLI process. Its failed
 // child must leave recovery files alone too. The record, not today's
 // declaration, determines which account lists this installation needs.
 const partial = JSON.parse(bytes);
 partial.owned.r2 = {};
 partial.owned.queues = {};
 partial.receipt.resources.queues = [];
 const partialBytes = Buffer.from(JSON.stringify(partial));
 await writeFile(record, partialBytes);
 const env = await isolatedQueue(t, {PATH:process.env.PATH, HOME:process.env.HOME});
 const cli = fileURLToPath(new URL('../../global/rer.mjs', import.meta.url));
 const result = spawnSync(process.execPath, [cli, 'deploy', '--cwd', f.root, '--remove', '--dry-run', '--json'],
  {env, encoding:'utf8', timeout:30000});
 assert.ifError(result.error);
 const message = result.stdout + result.stderr;
 assert.equal(result.status, 3, message);
 assert.match(message, /Workers Scripts: Read, D1: Read, Workers KV Storage: Read/);
 assert.doesNotMatch(message, /: Edit|Queues: Read|R2 Storage: Read|Turnstile:/);
 assert.deepEqual(await readFile(record), partialBytes);
 await unchanged();

 // Only a mutating command may reclaim another invocation's interrupted lock.
 const lock = record + '.lock';
 const lockBytes = Buffer.from(JSON.stringify({pid:2147483647, action:'deploy'}));
 await writeFile(lock, lockBytes, {mode:0o600});
 output.length = progress.length = 0;
 assert.equal(await f.run('--remove', '--dry-run'), 1, output.join(''));
 assert.match(output.join(''), /owner-state-locked/);
 assert.deepEqual(await readFile(lock), lockBytes);
 await rm(lock);

 // An interrupted secret change that readback can settle is advisory in a preview.
 const interrupted = JSON.parse(bytes);
 interrupted.pendingSecret = {binding:'WORKSPACE_NOTE', present:true, versionId:interrupted.receipt.provider.versionId};
 const interruptedBytes = Buffer.from(JSON.stringify(interrupted));
 await writeFile(record, interruptedBytes);
 output.length = progress.length = 0;
 assert.equal(await f.run('--remove', '--dry-run'), 0, output.join(''));
 assert.deepEqual(await readFile(record), interruptedBytes);
 await unchanged();

 // GET can prove a pending KV namespace empty.
 const pendingKV = JSON.parse(bytes);
 pendingKV.owned.kv[kv.title] = {status:'pending'};
 const kvBytes = Buffer.from(JSON.stringify(pendingKV));
 await writeFile(record, kvBytes);
 const kvStart = state.calls.length;
 output.length = progress.length = 0;
 assert.equal(await f.run('--remove', '--dry-run'), 0, output.join(''));
 const uncertain = JSON.parse(output.join('').trim().split('\n').at(-1)).resources.find(row => row.kind === 'kv');
 assert.deepEqual(uncertain, {kind:'kv', name:kv.title, id:kv.id, status:'pending-create'});
 assert.match(progress.join(''), /confirmed empty.*create response is missing/);
 assert.ok(state.calls.slice(kvStart).every(call => call.method === 'GET'));
 assert.deepEqual(await readFile(record), kvBytes);
 await unchanged();
 // The D1 list looks the same for an empty database and one holding data.
 const name = worker + '-interrupted';
 foreign.d1(name);
 const {db} = state.databases.at(-1);
 const pending = JSON.parse(bytes);
 pending.owned.d1[name] = {status:'pending'};
 const pendingBytes = Buffer.from(JSON.stringify(pending));
 await writeFile(record, pendingBytes);
 const previewPending = async () => {
  const start = state.calls.length;
  output.length = progress.length = 0;
  assert.equal(await f.run('--remove', '--dry-run'), 1, output.join(''));
  assert.match(output.join(''), /could not verify the complete inventory.*d1:fixture-production-interrupted.*emptiness is unconfirmed/);
  assert.doesNotMatch(output.join('') + progress.join(''), /"resources":|confirmed empty/);
  assert.ok(state.calls.slice(start).every(call => call.method === 'GET'));
  assert.deepEqual(await readFile(record), pendingBytes);
  await unchanged();
 };
 await previewPending();
 db.exec('CREATE TABLE keep_me (id INTEGER)');
 await previewPending();
 await rm(stranded);

 // Actual removal still checks the schema before the first delete.
 output.length = progress.length = 0;
 assert.equal(await f.run('--remove'), 1, output.join('') + progress.join(''));
 assert.match(output.join(''), /uncertain-resource-not-empty/);
 assert.equal(state.writes.length, writes);
 assert.deepEqual(await readFile(record), pendingBytes);
 db.exec('DROP TABLE keep_me');

 output.length = progress.length = 0;
 assert.equal(await f.run('--remove'), 0, output.join('') + progress.join(''));
 assert.equal(state.settings, null);
 assert.deepEqual(state.schedules, []);
 assert.deepEqual(state.namespaces, []);
 assert.deepEqual(state.databases.map(row => row.name), ['someone-elses-database']);
 assert.deepEqual(state.buckets.map(row => row.name), ['someone-elses-bucket']);
 assert.deepEqual(state.kv.map(row => row.title), ['someone-elses-kv']);
 assert.deepEqual(state.queues.map(row => row.queue_name), ['someone-elses-queue']);
 await assert.rejects(access(record), {code:'ENOENT'});
}
