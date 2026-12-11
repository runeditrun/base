import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deployProviderFixture } from './deploy-provider.mjs';

export async function checkFirstAssetPublication(t) {
 for (const scenario of ['eventually visible', 'never visible', 'unrelated refusal', 'different version', 'missing upload ID']) {
  await t.test(scenario, async child => {
   const {root,provider,run} = await deployProviderFixture(child, {r2:[],d1:[{binding:'DB'}]});
   const stylesheet = 'body { color: navy; }';
   await writeFile(join(root,'dist/client/app.css'),stylesheet);
   const {state} = provider;
   const worker = '/workers/scripts/fixture-production';
   const now = performance.now.bind(performance);
   let refused = 0, elapsed = 0, assetChecked = false;
   child.mock.method(performance, 'now', () => now() + elapsed);
   globalThis.fetch.mock.mockImplementation(async (input, init = {}) => {
    const url = new URL(input);
    const uploaded = state.version?.id;
    if (uploaded && url.pathname.endsWith(`${worker}/versions/${state.deployments[0].versions[0].version_id}`)) {
     if (scenario !== 'eventually visible' || refused < 3) {
      refused++;
      if (scenario === 'never visible') elapsed += 25_000;
      const code = scenario === 'unrelated refusal' ? 10000 : 10007;
      return Response.json({success:false,errors:[{code,message:code === 10007 ? 'This Worker does not exist' : 'Fixture refusal'}]}, {status:404});
     }
    }
    if (url.hostname.endsWith('.workers.dev') && url.pathname === '/app.css') {
     assetChecked = true;
     return new Response(stylesheet, {headers:{'content-type':'text/css'}});
    }
    const response = await provider.fetch(input, init);
    if (init.method !== 'PUT' || !url.pathname.endsWith(worker)) return response;
    assert.equal(state.deployments[0].versions[0].version_id,state.version.id);
    if (scenario === 'different version') state.deployments[0].versions[0].version_id = '12345678-1234-4321-acdc-123456789abc';
    if (scenario !== 'missing upload ID') return response;
    const result = await response.json();
    delete result.result.deployment_id;
    return Response.json(result);
   });
   const output = [];
   for (const stream of [process.stdout, process.stderr]) child.mock.method(stream, 'write', chunk => { output.push(String(chunk)); return true; });
   const code = await run();
   const message = output.join('');
   const {receipt} = JSON.parse(await readFile(join(root,'.rer/deploy/production.json'),'utf8'));
   assert.equal(state.writes.filter(row => row.method === 'PUT' && row.path === worker).length,1);
   assert.ok(state.writes.some(row => row.path === '/workers/assets/upload'));
   if (scenario === 'eventually visible') {
    assert.equal(code,0,message);
    assert.equal(refused,3);
    assert.equal(receipt?.provider.versionId,state.version.id);
    assert.equal(receipt?.health.ok,true);
    assert.equal(assetChecked,true);
   } else {
    assert.equal(code,1,message);
    assert.equal(receipt,null);
    assert.equal(assetChecked,false);
    if (scenario === 'never visible') {
     assert.ok(refused > 1);
     assert.match(message,/uploaded-worker-timeout/);
     assert.ok(message.includes(state.version.id));
    } else {
     assert.equal(refused,1);
     assert.match(message,/provider-http-404/);
    }
   }
  });
 }
}
