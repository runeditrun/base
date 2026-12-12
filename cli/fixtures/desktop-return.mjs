import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { installService, removeService, serviceStatus } from '../business/service.mjs';

// Exercise both unit formats without registering a job on the test host.
export async function desktopReturnChecks(root) {
 for (const platform of ['darwin', 'linux']) {
  const home = join(root, platform), calls = [];
  const service = { home, platform, joinId: 'a'.repeat(24), consent: true, harnessRevision: 'b'.repeat(40),
   run: async (_, args) => { calls.push(args); return { code: args[0] === 'print' ? 113 : 0 }; } };
  const { path } = await installService(service);
  const unit = await readFile(path, 'utf8');
  await removeService({ ...service, ...(platform === 'darwin' ? { stop: false } : { keepReceipt: true }) });
  assert.equal((await serviceStatus(service)).installed, false);
  const restore = { ...service, restore: true };
  calls.length = 0;
  await assert.rejects(installService({ ...restore, consent: false }), /explicit consent/);
  await assert.rejects(installService({ ...restore, harnessRevision: 'c'.repeat(40) }), /does not match its receipt/);
  await assert.rejects(stat(path), { code: 'ENOENT' });
  assert.equal(calls.length, 0);
  await installService(restore);
  assert.equal(await readFile(path, 'utf8'), unit);
  assert.ok(calls.some(args => args.includes(platform === 'darwin' ? 'bootstrap' : 'enable')));
  await removeService(service);
  await assert.rejects(installService(restore), /does not match its receipt/);
 }
}
