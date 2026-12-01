import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// These are the source commits of the releases exercised in the Business walk.
const releases = [
 { repository: 'just-every/run-nectar', tag: 'v0.1.2', commit: '57c4580e3086df15fd1311557240c113b57223c0' },
 { repository: 'just-every/run-platter', tag: 'v0.1.0', commit: 'f15ff2e73316addf93503aa2e7cfce1fd6cc6ab3' },
];

export async function releasedSetupSmoke(installed) {
 const onboarding = join(installed, 'onboarding');
 const { createInstallerModel, readSetupManifestBytes } = await import(pathToFileURL(join(onboarding, 'setup-manifest.mjs')));
 const schema = await readFile(join(onboarding, 'schema/SETUP.schema.json'));
 return Promise.all(releases.map(async ({ repository, tag, commit }) => {
  const file = `${repository}@${tag}:rer-setup.json`;
  const url = `https://raw.githubusercontent.com/${repository}/${commit}/rer-setup.json`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw Error(`Cannot load ${file}: HTTP ${response.status}`);
  const released = readSetupManifestBytes(new Uint8Array(await response.arrayBuffer()), schema, file);
  const read = manifest => readSetupManifestBytes(Buffer.from(JSON.stringify(manifest)), schema, file);

  // The walk declared the adapter's owner-name field alongside the released bindings.
  const displayName = { name: 'displayName', label: 'Owner name', kind: 'text', required: false, group: 'owner' };
  const manifest = read({ ...released, fields: [...released.fields, displayName] });
  const model = createInstallerModel(manifest, {}, { ownerBootstrap: true });
  const input = model.validateInput({ OWNER_EMAIL: 'owner@example.test', MAIL_PROVIDER: 'development', displayName: 'Tamsin Reyes' });
  assert.equal(input.displayName, 'Tamsin Reyes', file);
  assert.throws(() => model.validateInput({ ...input, displayName: ' ' }), /Invalid setup input displayName/);

  const secret = released.fields.find(field => field.kind === 'secret');
  for (const name of ['displayName', 'sessionSecret']) {
   const fields = released.fields.map(field => field === secret ? { ...field, name } : field);
   assert.throws(() => read({ ...released, fields }), /Invalid setup manifest.*\.fields\[\d+\]\.(name|kind)/);
  }
  return file;
 }));
}
