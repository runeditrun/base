import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Keep the synthetic v1 bytes fixed so changes to the v2 exporter cannot
// change the input to the legacy recovery test.
export async function checkLegacyRecovery(seed, recovered) {
 const input = 'exports/legacy.rer';
 const bytes = await readFile(new URL('./legacy-roles-v1.rer', import.meta.url), 'utf8');
 const archive = bytes.trimEnd().split('\n').map(JSON.parse);
 const roles = archive.flatMap(record => record.items ?? []).filter(item => item.table === 'members').map(item => item.row.role);
 assert.deepEqual(roles, ['owner', 'admin']);
 await writeFile(join(seed.root, input), bytes, { mode: 0o600 });
 const args = ['import', '--input', input, '--legacy-v1', '--yes', '--output', recovered];
 // A missing acknowledgement must be answered even when the owner grants read access only.
 const refusal = await seed.text(args, 4, { env: {
  NODE_OPTIONS: '--permission --allow-fs-read=*', RER_HOME: join(seed.root, '.rer-home'),
 } });
 assert.match(refusal.stderr, /requires --acknowledge-unverified-metadata/);
 await assert.rejects(stat(seed.state), { code: 'ENOENT' }); // No destination DB or recovery audit.
 const output = join(seed.root, recovered);
 await assert.rejects(stat(output), { code: 'ENOENT' });

 await seed.text([...args, '--acknowledge-unverified-metadata']);
 const audit = (await seed.data('SELECT details FROM rer_portability_recovery_audit'))[0].results.map(row => JSON.parse(row.details));
 assert.equal(audit.length, 1);
 assert.equal(audit[0].acknowledgedUnverifiedMetadata, true);
 assert.equal(audit[0].contentHash, archive.at(-1).contentHash);
 assert.equal((await stat(output)).mode & 0o777, 0o600);
 assert.equal(JSON.parse((await readFile(output, 'utf8')).split('\n', 1)[0]).version, 2);
}
