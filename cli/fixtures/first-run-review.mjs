import assert from 'node:assert/strict';
import { cp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Give the exported reference the same server-side first-content import as a
// seed using withFirstRun. The existing Worker serves every public response.
export async function addFirstRunReview(fixture) {
 const { root } = fixture;
 await cp(join(root, 'scripts/base-cli/modules/first-run'), join(root, 'src/modules/first-run'), { recursive: true });
 await fixture.sql('CREATE TABLE reviewed_company(address TEXT PRIMARY KEY)');
 await writeFile(join(root, 'src/company-review.dev.ts'), `import worker from './server.dev'
import { withFirstRun } from './modules/first-run/index.mjs'
import firstRun from './first-run.json'
import type { Bindings } from './core/platform/bindings.server'

export default withFirstRun<Bindings, typeof worker>(worker, {
 content: firstRun.content,
 async apply(env, content) {
  await env.DB.prepare('INSERT OR IGNORE INTO reviewed_company VALUES (?)').bind(content.address).run()
 },
})
`);
}

export async function checkFirstRunReview(fixture, url) {
 const address = '91 Harbour Street, Astoria, OR 97103';
 assert.deepEqual((await fixture.sql('SELECT address FROM reviewed_company'))[0].results, [{ address }]);
 for (const path of ['/src/first-run.json', '/src/first-run.json?import', '/src/first-run.json?raw']) {
  const response = await fetch(url + path);
  assert.equal(response.status, 404, path);
  assert.ok(!(await response.text()).includes(address), path);
 }
 const module = await fetch(url + '/src/first-run?import');
 assert.equal(module.ok, false, 'Vite must keep the resolved first-run module on the server');
 assert.ok(!(await module.text()).includes(address));
 const branding = await fetch(url + '/src/branding.json');
 assert.equal(branding.status, 200);
 assert.ok((await branding.json()).name);
}
