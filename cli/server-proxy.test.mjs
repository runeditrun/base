import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { trafficProxy } from './server-proxy.mjs';

test('the review address keeps first-run company input server-side', async t => {
 const served = [];
 const runtime = createServer((req, res) => {
  served.push(req.url);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ title: 'Example company' }));
 });
 runtime.listen(0, '127.0.0.1');
 await once(runtime, 'listening');
 t.after(() => new Promise(resolve => runtime.close(resolve)));

 const proxy = await trafficProxy({
  host: '127.0.0.1',
  port: 0,
  target: runtime.address().port,
  activity: { begin: () => () => {} },
  devKey: 'local-test-key',
 });
 t.after(() => proxy.close());

 const origin = `http://127.0.0.1:${proxy.port}`;
 for (const headers of [{}, { 'x-rer-dev-key': 'local-test-key' }]) {
  const response = await fetch(origin + '/src/first-run.json', { headers });
  assert.equal(response.status, 404);
  await response.text();
 }
 const brand = await fetch(origin + '/api/brand');
 assert.deepEqual(await brand.json(), { title: 'Example company' });
 assert.deepEqual(served, ['/api/brand']);
});
