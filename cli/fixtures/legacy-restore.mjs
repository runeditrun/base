import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ContentVerifier } from '../../modules/portability/format.mjs';
import { rawSchemaIdentityOf } from '../../modules/portability/schema-legacy.mjs';

// Encode the fixture's source rows with the v1 table checksum and closing record.
export async function checkLegacyRecovery(seed, source, recovered) {
 const input = 'exports/legacy.rer';
 const [manifest, ...parts] = (await readFile(join(seed.root, source), 'utf8')).trimEnd().split('\n').map(JSON.parse);
 parts.pop();
 const roles = parts.flatMap(part => part.items).filter(item => item.table === 'members').map(item => item.row.role);
 assert.deepEqual(roles, ['owner', 'admin']);
 manifest.version = 1;
 delete manifest.schemaObjects;
 delete manifest.migrationLedger;
 delete manifest.migrations;
 manifest.schema = await rawSchemaIdentityOf(manifest.tables);
 const content = new ContentVerifier(manifest);
 for (const part of parts) for (const item of part.items) content.add(item);
 const closing = { kind: 'closing', partCount: parts.length, contentHash: content.digest() };
 await writeFile(join(seed.root, input), [manifest, ...parts, closing].map(r => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 });

 const args = ['import', '--input', input, '--legacy-v1', '--yes', '--output', recovered];
 const refusal = await seed.text(args, 4);
 assert.match(refusal.stderr, /requires --acknowledge-unverified-metadata/);
 await assert.rejects(stat(seed.state), { code: 'ENOENT' }); // No destination DB or recovery audit.
 const output = join(seed.root, recovered);
 await assert.rejects(stat(output), { code: 'ENOENT' });

 await seed.text([...args, '--acknowledge-unverified-metadata']);
 const audit = (await seed.data('SELECT details FROM rer_portability_recovery_audit'))[0].results.map(row => JSON.parse(row.details));
 assert.equal(audit.length, 1);
 assert.equal(audit[0].acknowledgedUnverifiedMetadata, true);
 assert.equal(audit[0].contentHash, closing.contentHash);
 assert.equal((await stat(output)).mode & 0o777, 0o600);
 assert.equal(JSON.parse((await readFile(output, 'utf8')).split('\n', 1)[0]).version, 2);
}
