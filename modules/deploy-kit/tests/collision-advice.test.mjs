import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { nativeWorkerCheck } from '../native-upload.mjs';
import { writeOwnerState } from '../owner.mjs';

const accountId = 'a'.repeat(32), worker = 'penny-production';
const target = {accountId, project:'just-every/penny', environment:'production', worker};
// A Cloudflare account whose Worker is live and healthy.
const live = {accountId, async request(path) { if (path === `/workers/scripts/${worker}/settings`) return {bindings:[]}; throw new Error(`unexpected ${path}`); }, async list() { return []; }};

test('a collision refusal never says to remove a resource: it is yours when the standard record shows rer made it, and stops when none does', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'collision-')));
  t.after(() => rm(home, {recursive:true, force:true}));
  // The tool's hook reads its record from here, where there is none.
  const statePath = join(home, '.rer', 'deploy', 'environments', 'production', 'state.json');
  const refusal = () => nativeWorkerCheck({api:live, target, statePath, notice:() => {}}).then(() => assert.fail('refused'), error => error.message);

  const without = await refusal();
  assert.match(without, /Worker penny-production already exists/);
  assert.match(without, /Do not remove it/);
  assert.doesNotMatch(without, /delete that Worker|remove it yourself/);

  const standard = join(home, '.rer', 'deploy', 'production.json');
  await mkdir(dirname(standard), {recursive:true});
  await writeOwnerState(standard, {version:1, kind:'rer-deploy-owner-state', ...target, owned:{worker:{status:'created'}, d1:{}, r2:{}, kv:{}, queues:{}}, receipt:null});
  const named = await refusal();
  assert.ok(named.includes(`worker:${worker} is yours: ${standard} records rer creating it`));
  assert.match(named, /did not find that record\. Do not remove it/);
  assert.doesNotMatch(named, /delete that Worker|remove it yourself/);
});
