import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture } from './reference.mjs';

export async function checkFoundationRuntime(t) {
 const f = await fixture('foundation', t);
 await f.documented('pnpm install --frozen-lockfile');
 await f.documented('pnpm run build');
 const scratch = join(f.root, '..', 'runtime-temp');
 await mkdir(scratch);
 async function runtime(label, invalid = false, direct = false) {
  const child = direct ? f.launch(['tests/runtime.mjs'], process.execPath, { TMPDIR: scratch })
   : f.launch(['run', 'test:runtime'], 'pnpm', { TMPDIR: scratch });
  const code = await child.done;
  const output = child.stdoutText + child.stderrText;
  t.diagnostic(`Foundation ${label} exited ${code} with ${Buffer.byteLength(output)} bytes`);
  assert.equal(code, invalid ? 1 : 0, output.slice(-2000));
  assert.doesNotMatch(output, /ENOBUFS/);
  if (invalid) {
   assert.match(output, /synthetic_missing_table/);
   assert.doesNotMatch(output, /HTTP-001 passed/);
  } else {
   assert.match(output, /HTTP-001 passed against emitted local Worker/);
  }
  assert.deepEqual((await readdir(scratch)).filter(name => name.startsWith('foundation-runtime-')), []);
 }
 await runtime('normal');
 // Wrangler redraws the whole table after each migration. Exercise enough real
 // progress to exceed execFileSync's 1 MiB default before the Worker starts.
 const directory = join(f.root, 'migrations/core');
 for (let n = 1001; n <= 1068; n++) {
  await writeFile(join(directory, `${n}_stream_fixture_${'m'.repeat(100)}.sql`),
   `CREATE TABLE synthetic_progress_${n} (id INTEGER PRIMARY KEY);\n`, { flag: 'wx' });
 }
 await runtime('large migrations');
 await writeFile(join(directory, '9999_stream_fixture_invalid.sql'), 'SELECT * FROM synthetic_missing_table;\n', { flag: 'wx' });
 await runtime('invalid queued', true);
 await runtime('invalid direct', true, true);
}
