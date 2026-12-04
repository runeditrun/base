import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { D1 } from '../../modules/container/adapters/d1.mjs';
import { createPortability, editionSchemaIdentity } from '../../modules/portability/index.mjs';
import { exportArchive, importArchive } from '../../modules/portability/files.mjs';
import { createErasure } from '../../modules/erasure/index.mjs';

// The rollback target already owns the new data model. Only the writer changes
// in the next release. The two notes have distinct subjects, including one
// outside the requested erasure.
export async function checkAdditivePutback() {
 const root = await mkdtemp(join(tmpdir(), 'rer-additive-putback-'));
 const source = new D1(join(root, 'source.sqlite')), restored = new D1(join(root, 'restore.sqlite'));
 try {
  const migrations = await Promise.all(['portability/schema/portability.sql', 'erasure/schema/erasure.sql', 'erasure/schema/erasure-rates.sql']
   .map(path => readFile(new URL('../../modules/' + path, import.meta.url), 'utf8')));
  const base = 'CREATE TABLE people(id TEXT PRIMARY KEY)';
  const forward = 'CREATE TABLE oc_notes(id TEXT PRIMARY KEY, subject TEXT REFERENCES people(id), body TEXT NOT NULL)';
  for (const db of [source, restored]) await db.exec([...migrations,base,forward].join(';\n'));
  // The independently provisioned restore target is the producer's replay.
  const policy = {product:'notes', includeTables:['oc_notes'], editionSchema:await editionSchemaIdentity(restored)};
  const service = db => createPortability({db,policy});
  const erase = async (db,id) => {
   const portability = await service(db);
   const erasure = createErasure({db,portability,declarations:[{entity:'person',root:{table:'people'},
    edges:[{table:'oc_notes',from:'people',on:{subject:'id'}}]}]});
   const operation = await erasure.start('person',{id});
   assert.equal((await erasure.run(operation.id)).phase,'complete');
  };
  const backup = join(root,'installation.rer');
  await source.exec("INSERT INTO people VALUES('early'),('one'),('two')");
  await erase(source,'early');
  await source.exec("INSERT INTO oc_notes VALUES('a','one','first note'),('b','two','other note')");
  const rollback = await service(source);
  await exportArchive(rollback,backup);
  const target = await service(restored);
  const concurrent = await createPortability({db:restored, policy:{...policy, async validateStaged() {
   await restored.exec("CREATE TRIGGER hold_notes BEFORE INSERT ON oc_notes BEGIN SELECT RAISE(ABORT,'held'); END");
  }}});
  await assert.rejects(importArchive(concurrent,backup),/malformed JSON/i);
  assert.equal(await restored.prepare('SELECT COUNT(*) AS n FROM people').first('n'),0);
  assert.ok(await restored.prepare("SELECT name FROM sqlite_master WHERE name='hold_notes'").first());
  await restored.exec('DROP TRIGGER hold_notes');
  await importArchive(target,backup);
  const rows = async db => (await db.prepare('SELECT * FROM oc_notes ORDER BY id').all()).results;
  assert.deepEqual(await rows(restored),await rows(source));
  await erase(source,'one');
  assert.deepEqual(await rows(source),[{id:'b',subject:'two',body:'other note'}]);
  assert.equal(await source.prepare("SELECT id FROM people WHERE id='one'").first(),null);

  // A prepared erasure batch cannot commit through a schema change, even on
  // a long-lived service. Neither the old table nor the dependent is touched.
  const fence = await rollback.invalidateTransfersStatements();
  await source.exec('CREATE TABLE unexpected_subject_notes(subject TEXT)');
  await assert.rejects(source.batch([source.prepare("DELETE FROM oc_notes WHERE id='b'"),...fence]),/malformed JSON/i);
  assert.equal((await rows(source)).length,1);
  await assert.rejects(erase(source,'two'),/schema_mismatch:edition/);
  await assert.rejects(exportArchive(rollback,join(root,'drift.rer')),/schema_mismatch:edition/);
  await restored.exec('CREATE TABLE unexplained(subject TEXT)');
  const before = await rows(restored);
  await assert.rejects(importArchive(target,backup),/schema_mismatch:edition/);
  assert.deepEqual(await rows(restored),before);
  await restored.exec('DROP TABLE unexplained');
  // Alter a declared definition, without introducing any new table name.
  await restored.exec('ALTER TABLE oc_notes ADD COLUMN unreviewed TEXT');
  await assert.rejects(service(restored),/schema_mismatch:edition/);
 } finally {
  await Promise.all([source.close(),restored.close()]);
  await rm(root,{recursive:true,force:true});
 }
}
