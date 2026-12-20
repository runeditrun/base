import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

// Keep the probe live through both Worker restarts. ctx.exports shows the
// entrypoints workerd actually registered, even when source just changed.
export async function checkWorkerReload(root, url) {
 const file = join(root, 'src/core/app/hono.ts'), entry = join(root, 'src/server.dev.ts');
 const source = await readFile(file, 'utf8'), worker = await readFile(entry, 'utf8');
 const edited = source.replace('  return app\n', `  app.get('/api/reload', c => c.text(c.executionCtx.exports.Reload ? 'registered' : 'edited'))
  app.post('/api/reload', async c => {
    await c.env.DB.prepare("INSERT INTO local_upgrade VALUES ('saved during dev')").run()
    return c.text('saved')
  })
  return app
`);
 assert.notEqual(edited, source);
 const route = url + '/api/reload';
 async function expectRoute(status, text, restarting = false) {
  const signal = AbortSignal.timeout(60_000);
  for (;;) {
   const response = await fetch(route, { signal, redirect: 'manual' });
   const body = await response.text();
   if (response.status === 200) assert.match(body, /^(edited|registered)$/);
   else if (restarting && response.status === 503) {
    const retry = Number(response.headers.get('retry-after'));
    assert.ok(Number.isInteger(retry) && retry > 0);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.has('x-reference-dispatch'), false);
    await pause(1000 * retry, undefined, { signal });
    continue;
   } else assert.equal(response.status, 404);
   // During a restart the proxy can return its own 404. Require the Worker.
   if (response.headers.get('x-reference-dispatch') === 'hono' && response.status === status && (!text || body === text)) return;
   await pause(50, undefined, { signal });
  }
 }
 await expectRoute(404);
 try {
  await writeFile(file, edited);
  await expectRoute(200, 'edited');
  const saved = await fetch(route, { method: 'POST', signal: AbortSignal.timeout(30_000) });
  assert.equal(saved.status, 200);
  assert.equal(await saved.text(), 'saved');
  try {
   await writeFile(entry, worker + '\nexport const Reload = { fetch: () => new Response() }\n');
   await expectRoute(200, 'registered', true);
  } finally { await writeFile(entry, worker); }
  await expectRoute(200, 'edited', true);
 } finally { await writeFile(file, source); }
 await expectRoute(404);
}
