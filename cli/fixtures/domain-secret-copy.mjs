import assert from 'node:assert/strict';

// Read back a version from the local recorder with the destination restriction missing.
export async function checkDomainSecretCopy(kit, provider) {
 const { state } = provider, live = state.version.id;
 const set = () => kit('secret', {...process.env, ALPHA:'fixture-a', BETA:'fixture-b'}, '--set','ALPHA','--set','BETA');
 const original = globalThis.fetch;
 let partial = false;
 try {
  globalThis.fetch = async (url, init) => {
   const response = await original(url, init);
   if (partial && new URL(url).pathname.endsWith('/versions/' + state.versions[0].id) && state.versions[0].id !== live) {
    const body = await response.json();
    const grant = body.result.resources.bindings.find(row => row.type === 'send_email');
    delete grant.allowed_destination_addresses;
    return Response.json(body);
   }
   return response;
  };
  provider.fail('POST', /\/deployments$/, {status:400});
  await assert.rejects(set());
  const pending = state.versions[0].id;
  assert.notEqual(pending, live);
  partial = true;
  await assert.rejects(set(), /secret-copy-settings-changed/);
  assert.equal(state.version.id, live);
  assert.ok(!state.deployments.some(row => row.versions.some(version => version.version_id === pending)));
 } finally { globalThis.fetch = original; }
}
