import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hash } from '../../modules/deploy-kit/validation.mjs';
import { main as owner } from '../../modules/deploy-kit/owner-cli.mjs';
import { deployProviderFixture } from './deploy-provider.mjs';

const door = 'RER_IMPORT_DOOR';
// A switchable declaration: the switch is a public setting with a default, and no input sets it.
const switchable = {r2:[], vars:{[door]:'off'}, publicSettings:[door], secrets:[{binding:door, environment:door, optional:true}]};
const shown = rows => rows.find(row => row.name === door);

// What one provider surface answers for the uploaded switch: nothing, or a contrary on.
function alter(body, readback) {
 const rows = body.result.resources?.bindings ?? body.result.bindings;
 assert.deepEqual(shown(rows), {type:'plain_text', name:door, text:'off'});
 rows.splice(rows.indexOf(shown(rows)), 1, ...(readback === 'on' ? [{type:'plain_text', name:door, text:'on'}] : []));
 return Response.json(body);
}

/** The default reaches a fresh Worker as a plain switch. Deploy plans, records and reads it back
 * as that switch, and health reads it from the receipt: each refuses when Worker settings or
 * the serving version omit or contradict it. */
export async function checkDefaultDoor(t, operation) {
 for (const surface of ['settings','version']) for (const readback of ['missing','on']) await t.test(`${surface} ${readback}`, async t => {
  const f = await deployProviderFixture(t, switchable);
  delete process.env[door];
  const {state} = f.provider;
  const record = async () => JSON.parse(await readFile(join(f.root, '.rer/deploy/production.json')));
  if (operation === 'health') assert.equal(await f.run(), 0);
  const original = globalThis.fetch, writes = state.writes.length;
  let altered = 0;
  try {
   globalThis.fetch = async (url, init) => {
    const response = await original(url, init), {pathname} = new URL(url);
    const read = (init?.method ?? 'GET') === 'GET' && state.version && pathname.endsWith(surface === 'settings' ? '/settings' : '/versions/' + state.version.id);
    if (!read || !response.ok) return response;
    altered++;
    return alter(await response.json(), readback);
   };
   if (operation === 'health') {
    await assert.rejects(owner(['health','--environment','production','--declaration','deploy.json'], process.env, {cwd:f.root}), /binding-readback-mismatch/);
    assert.equal(state.writes.length, writes);
   } else {
    assert.notEqual(await f.run(), 0, 'deploy must refuse an unconfirmed default switch');
    const refused = await record();
    assert.equal(refused.receipt, null);
    assert.equal(refused.pendingUpload.importDoor, 'off');
   }
   assert.ok(altered > 0);
  } finally { globalThis.fetch = original; }
  // With both surfaces answering, the same command finishes: the switch is in the plan's
  // variables, the receipt and both reads, and a repeat changes nothing.
  assert.equal(await f.run(), 0);
  const {receipt, pendingUpload} = await record();
  assert.equal(pendingUpload, undefined);
  assert.equal(receipt.config.vars[door], 'off');
  for (const rows of [state.settings.bindings, state.version.resources.bindings]) assert.deepEqual(shown(rows), {type:'plain_text', name:door, text:'off'});
  await owner(['health','--environment','production','--declaration','deploy.json'], process.env, {cwd:f.root});
  const settled = state.writes.length;
  assert.equal(await f.run(), 0);
  assert.equal(state.writes.length, settled);
  assert.deepEqual((await record()).receipt.provider, receipt.provider);
 });
}


export async function checkLegacyDoor(t, declaration = {...switchable, vars:{[door]:'on'}}) {
 const f = await deployProviderFixture(t, declaration);
 const file = join(f.root, '.rer/deploy/production.json');
 const record = async () => JSON.parse(await readFile(file));
 const {state} = f.provider;
 f.provider.fail('PUT', /^\/workers\/scripts\/fixture-production$/, {afterApply:true, unreadable:true});
 process.env[door] = 'off';
 assert.notEqual(await f.run(), 0);
 const pending = await record();
 assert.equal(pending.receipt, null);
 assert.equal(pending.pendingUpload.importDoor, 'off');
 assert.equal(shown(state.version.resources.bindings).text, 'off');
 delete pending.pendingUpload.importDoor; // Historical first upload saved only its fingerprint.
 await writeFile(file, JSON.stringify(pending));
 delete process.env[door];
 state.settings.bindings = state.settings.bindings.filter(row => row.name !== door);
 state.version.resources.bindings = state.version.resources.bindings.filter(row => row.name !== door);
 const writes = state.writes.length;
 assert.notEqual(await f.run(), 0);
 assert.equal(state.writes.length, writes);
 assert.equal((await record()).pendingUpload.fingerprint, pending.pendingUpload.fingerprint);
 process.env[door] = 'off';
 assert.equal(await f.run(), 0);
 assert.equal((await record()).receipt.config.vars[door], 'off');

 // Read an older receipt through independent health. Its declaration list
 // included the switch, while config.vars omitted the public default.
 const old = await record();
 old.receipt.secrets.push(door);
 delete old.receipt.config.vars[door];
 old.receipt.configSha256 = hash(old.receipt.config);
 await writeFile(file, JSON.stringify(old));
 delete process.env[door];
 const health = () => owner(['health','--environment','production','--declaration','deploy.json'], process.env, {cwd:f.root});
 const before = state.writes.length;
 await health();
 const settings = state.settings.bindings;
 state.settings.bindings = settings.filter(row => row.name !== door);
 await assert.rejects(health(), /binding-readback-mismatch/);
 state.version.resources.bindings = state.version.resources.bindings.filter(row => row.name !== door);
 await assert.rejects(health(), /binding-readback-mismatch/);
 assert.equal(state.writes.length, before);
}

export async function checkChangedDoor(t) {
 const other = 'OTHER_SETTING';
 const f = await deployProviderFixture(t, {...switchable, vars:{[door]:'on'},
  secrets:[...switchable.secrets, {binding:other, environment:other, optional:true}]});
 const {state} = f.provider;
 const receipt = async () => JSON.parse(await readFile(join(f.root, '.rer/deploy/production.json'))).receipt;
 const health = () => owner(['health','--environment','production','--declaration','deploy.json'], process.env, {cwd:f.root});
 delete process.env[door];
 assert.equal(await f.run(), 0);
 assert.equal((await receipt()).config.vars[door], 'on');
 await writeFile(join(f.root, 'deploy.env'), door + '=off\n' + other + '=fixture-setting\n', {mode:0o600});
 assert.equal(await f.run('--env-file','deploy.env','--set-secret',door + ',' + other), 0);
 const changed = await receipt();
 assert.equal(changed.provider.versionId, state.version.id);
 assert.equal(changed.config.vars[door], undefined);
 assert.ok(changed.secrets.includes(door));
 assert.equal(state.secrets.find(row => row.name === door).value, 'off');
 await health();
 const original = state.version.resources.bindings;
 state.version.resources.bindings = original.filter(row => row.name !== door);
 const writes = state.writes.length;
 await assert.rejects(health(), /binding-readback-mismatch/);
 assert.equal(state.writes.length, writes);
 state.version.resources.bindings = original;
 assert.equal(await f.run('--unset-secret', door), 0);
 assert.equal((await receipt()).config.vars[door], 'on');
 await health();
}
