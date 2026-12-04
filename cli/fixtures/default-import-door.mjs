import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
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
