import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { portabilityFixture } from './fixtures/portability.mjs';
import { D1 } from '../modules/container/adapters/d1.mjs';
import { createPortability } from '../modules/portability/index.mjs';
import { exportArchive, importArchive } from '../modules/portability/files.mjs';
import { migrationReplay } from '../modules/portability/migration-history.mjs';

const additive = `CREATE TABLE later_notes (id TEXT PRIMARY KEY, body TEXT NOT NULL);
ALTER TABLE computed_entries ADD COLUMN priority INTEGER NOT NULL DEFAULT 5;
CREATE INDEX computed_entries_priority ON computed_entries(priority);`;

// An owner's backup outlives the release that made it: later migrations that only
// add tables, defaulted columns or indexes must not strand it. Any other schema
// difference is still refused before anything is written.
test('an archive made before later additive migrations restores into the upgraded installation, over rows the migrations seed; other differences are refused', { timeout: 15 * 60_000 }, async t => {
 await checkColumnCopyRestores(t);
 await checkFkChildRebuildRestores(t);
 const seed = await portabilityFixture(t);
 const migration = name => join(seed.root, 'migrations/core', name);
 await seed.run(['export', '--output', 'exports/empty.rer']);
 await seed.data("INSERT INTO computed_entries(id,quantity,unit_price,label) VALUES('first',3,125,'café'),('second',2,75,NULL)");
 const original = 'SELECT id,quantity,unit_price,label,total,description FROM computed_entries ORDER BY id', rows = (await seed.data(original))[0].results;
 await seed.run(['export', '--output', 'exports/older.rer']);

 await writeFile(migration('1000_later.sql'), additive);
 await seed.run(['reset', '--yes']);
 const restored = (await seed.run(['import', '--input', 'exports/older.rer'])).at(-1);
 assert.deepEqual(restored.bridged.migrations, ['1000_later.sql']);
 assert.deepEqual(restored.bridged.tables, ['later_notes']);
 assert.deepEqual(restored.bridged.columns, { computed_entries: ['priority'] });
 assert.deepEqual((await seed.data(original))[0].results, rows);
 assert.deepEqual((await seed.data('SELECT DISTINCT priority FROM computed_entries'))[0].results, [{ priority: 5 }]);
 assert.equal((await seed.data('SELECT COUNT(*) AS n FROM later_notes'))[0].results[0].n, 0);

 // The restored installation's own archive is current and imports normally.
 const current = (await seed.run(['export', '--output', 'exports/current.rer'])).at(-1);
 await seed.run(['reset', '--yes']);
 const again = (await seed.run(['import', '--input', 'exports/current.rer', '--yes'])).at(-1);
 assert.equal(again.contentHash, current.contentHash);
 assert.equal(again.bridged, undefined);

 const refused = async (file, reason) => {
  await seed.run(['reset', '--yes']);
  const events = await seed.run(['import', '--input', file, '--yes'], 4);
  assert.match(events.find(event => event.event === 'error').message, reason);
  assert.equal((await seed.data('SELECT COUNT(*) AS n FROM computed_entries'))[0].results[0].n, 0);
  assert.equal((await seed.data('SELECT COUNT(*) AS n FROM rer_portability_jobs'))[0].results[0].n, 0);
 };
 // A migration the archive has and this installation lacks.
 await unlink(migration('1000_later.sql'));
 await refused('exports/current.rer', /migration_ledger:unknown:1000_later\.sql/);
 // A later migration that renames a column is not additive.
 await writeFile(migration('1000_later.sql'), additive);
 await writeFile(migration('1001_rename.sql'), 'ALTER TABLE computed_entries RENAME COLUMN label TO caption;');
 await refused('exports/older.rer', /schema_mismatch/);
 // A later migration that adds a column and also purges rows would be skipped by
 // the restored rows, so it is refused like any other non-additive change.
 await unlink(migration('1001_rename.sql'));
 await writeFile(migration('1001_purge.sql'), "ALTER TABLE computed_entries ADD COLUMN reviewed INTEGER;\nDELETE FROM computed_entries WHERE label IS NULL;");
 await refused('exports/older.rer', /schema_mismatch/);
 // A later purge or backfill leaves the schema as the archive has it, yet its rows
 // would still skip the change: refused, naming the migration. An index restores.
 await unlink(migration('1001_purge.sql'));
 await writeFile(migration('1001_purge.sql'), 'DELETE FROM computed_entries WHERE label IS NULL;');
 await refused('exports/current.rer', /schema_mismatch:migration_data\): migration 1001_purge\.sql/);
 await unlink(migration('1001_purge.sql'));
 await writeFile(migration('1001_backfill.sql'), "UPDATE computed_entries SET label='unlabelled' WHERE label IS NULL;");
 await refused('exports/current.rer', /schema_mismatch:migration_data\): migration 1001_backfill\.sql/);
 await unlink(migration('1001_backfill.sql'));
 await writeFile(migration('1001_index.sql'), 'CREATE INDEX computed_entries_label ON computed_entries(label);');
 await seed.run(['reset', '--yes']);
 assert.equal((await seed.run(['import', '--input', 'exports/current.rer', '--yes'])).at(-1).contentHash, current.contentHash);
 assert.deepEqual((await seed.data(original))[0].results, rows);
 // An archive from an installation one index ahead has this schema, but names a
 // migration this installation never applied: it is newer, and refused.
 await seed.run(['export', '--output', 'exports/newer.rer']);
 await unlink(migration('1001_index.sql'));
 await refused('exports/newer.rer', /migration_ledger:unknown:1001_index\.sql/);

 // A fresh installation holds the rows its own migrations insert, as a seed's
 // default settings: they are not the owner's data and do not block a restore.
 await writeFile(migration('1002_settings.sql'), "CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);\nINSERT INTO app_settings VALUES('currency','USD'),('week_start','monday');");
 const settings = 'SELECT key,value FROM app_settings ORDER BY key', defaults = [{ key: 'currency', value: 'USD' }, { key: 'week_start', value: 'monday' }];
 await seed.run(['reset', '--yes']);
 // An archive made before the settings table restores and keeps its seeded rows.
 assert.deepEqual((await seed.run(['import', '--input', 'exports/current.rer', '--yes'])).at(-1).bridged.tables, ['app_settings']);
 assert.deepEqual((await seed.data(settings))[0].results, defaults);
 // The owner's changed setting in an archive replaces the fresh installation's default.
 await seed.data("UPDATE app_settings SET value='EUR' WHERE key='currency'");
 const edited = (await seed.run(['export', '--output', 'exports/settings.rer'])).at(-1);
 await seed.run(['reset', '--yes']);
 assert.equal((await seed.run(['import', '--input', 'exports/settings.rer', '--yes'])).at(-1).contentHash, edited.contentHash);
 assert.deepEqual((await seed.data(settings))[0].results, [{ key: 'currency', value: 'EUR' }, defaults[1]]);
 assert.deepEqual((await seed.data(original))[0].results, rows);
 // A row the migrations did not insert still refuses, explaining the next step without internal table names.
 // The refused newer archive leaves a reset, migrated installation.
 await refused('exports/newer.rer', /migration_ledger:unknown:1001_index\.sql/);
 await seed.data("INSERT INTO app_settings VALUES('locale','en-AU')");
 const occupied = await seed.run(['import', '--input', 'exports/settings.rer', '--yes'], 4);
 const refusal=occupied.find(event => event.event === 'error').message;
 assert.match(refusal,/empty installation/);
 assert.match(refusal, /\breset --yes and [^\n]+\bimport --input exports\/settings\.rer again\./);
 assert.doesNotMatch(refusal,/app_settings/);
 assert.deepEqual((await seed.data(settings))[0].results, [{ key: 'currency', value: 'USD' }, { key: 'locale', value: 'en-AU' }, defaults[1]]);
});

async function checkColumnCopyRestores(t) {
 const root=await mkdtemp(join(tmpdir(),'rer-column-copy-'));
 const databases=[];
 t.after(async()=>{
  await Promise.all(databases.map(db=>db.close()));
  await rm(root,{recursive:true,force:true});
 });
 const schema=await readFile(new URL('../modules/portability/schema/portability.sql',import.meta.url),'utf8');
 const policy={product:'column-copy'};
 const initial={name:'0001_quotes.sql',statements:[
  "CREATE TABLE quotes(id INTEGER PRIMARY KEY, currency TEXT NOT NULL DEFAULT 'AUD' CHECK(currency IN ('AUD','USD')), note TEXT)",
  'CREATE TABLE lines(quote_id INTEGER REFERENCES quotes(id) ON DELETE CASCADE, amount INTEGER)',
 ]};
 const connect=async (name,plan)=>{
  const db=new D1(join(root,name+'.sqlite'));
  databases.push(db);
  await db.exec(schema);
  await db.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for(const migration of plan) {
   for(const sql of migration.statements)await db.exec(sql);
   await db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(migration.name).run();
  }
  return {db,service:await createPortability({db,policy,migrations:async()=>migrationReplay(plan,policy)})};
 };
 const source=await connect('source',[initial]),path=join(root,'old.rer');
 await source.db.exec("INSERT INTO quotes VALUES(1,'USD','design'),(2,'AUD','prints'); INSERT INTO lines VALUES(1,4200)");
 await exportArchive(source.service,path);
 const copy=declaration=>({name:'0002_widen.sql',statements:[
  "ALTER TABLE quotes ADD COLUMN priority INTEGER NOT NULL DEFAULT 5",
  `ALTER TABLE quotes ADD COLUMN currency_next ${declaration} CHECK(currency_next IN ('AUD','USD','EUR'))`,
  'UPDATE quotes SET currency_next=currency',
  'ALTER TABLE quotes DROP COLUMN currency',
  'ALTER TABLE quotes RENAME COLUMN currency_next TO currency',
 ]});
 const restored=await connect('widened',[initial,copy("TEXT NOT NULL DEFAULT 'AUD'")]);
 await importArchive(restored.service,path);
 assert.deepEqual((await restored.db.prepare('SELECT id,currency,note,priority FROM quotes ORDER BY id').all()).results,[
  {id:1,currency:'USD',note:'design',priority:5},{id:2,currency:'AUD',note:'prints',priority:5},
 ]);
 assert.deepEqual((await restored.db.prepare('SELECT quote_id,amount FROM lines').all()).results,[{quote_id:1,amount:4200}]);
 await restored.db.exec("INSERT INTO quotes(id,currency) VALUES(3,'EUR')");
 for(const [name,declaration] of [
  ['type',"BLOB NOT NULL DEFAULT 'AUD'"],
  ['nullability',"TEXT DEFAULT 'AUD'"],
  ['default',"TEXT NOT NULL DEFAULT 'USD'"],
 ]) {
  const refused=await connect(name,[initial,copy(declaration)]);
  await assert.rejects(importArchive(refused.service,path),/schema_mismatch:migration_data:0002_widen\.sql/);
  assert.equal(await refused.db.prepare('SELECT count(*) AS count FROM quotes').first('count'),0);
 }
}

async function checkFkChildRebuildRestores(t) {
 const root=await mkdtemp(join(tmpdir(),'rer-fkchild-rebuild-'));
 const databases=[];
 t.after(async()=>{
  await Promise.all(databases.map(db=>db.close()));
  await rm(root,{recursive:true,force:true});
 });
 const schema=await readFile(new URL('../modules/portability/schema/portability.sql',import.meta.url),'utf8');
 const connect=async (name,plan,policy={product:'fkchild-rebuild'})=>{
  const db=new D1(join(root,name+'.sqlite'));
  databases.push(db);
  await db.exec(schema);
  await db.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for(const migration of plan) {
   for(const sql of migration.statements)await db.exec(sql);
   await db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(migration.name).run();
  }
  return {db,service:await createPortability({db,policy,migrations:async()=>migrationReplay(plan,policy)})};
 };

 // FK child table with ON DELETE CASCADE from parent (Mallet 0125 shape):
 // 4-statement CREATE _next / INSERT / DROP / RENAME, 5-statement copy/drop/create/copy-back/drop,
 // and rename-first 4-statement rebuild (when unreferenced) all restore cleanly with parent untouched.
 const base={name:'0001_init.sql',statements:[
  "CREATE TABLE parents(kind TEXT NOT NULL CHECK(kind IN ('asset','contact','customerAccount')), id TEXT NOT NULL, label TEXT NOT NULL, PRIMARY KEY(kind,id))",
  "CREATE TABLE child_revisions(kind TEXT NOT NULL CHECK(kind='asset'), id TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY(kind,id), FOREIGN KEY(kind,id) REFERENCES parents(kind,id) ON DELETE CASCADE)",
  "CREATE TRIGGER child_delete AFTER DELETE ON parents BEGIN DELETE FROM child_revisions WHERE kind=OLD.kind AND id=OLD.id; END",
 ]};
 const source=await connect('source',[base]),archivePath=join(root,'child.rer');
 await source.db.exec("INSERT INTO parents VALUES('asset','a1','Lift 1'),('asset','a2','Lift 2'),('contact','c1','Pat')");
 await source.db.exec("INSERT INTO child_revisions VALUES('asset','a1',1),('asset','a2',2)");
 await exportArchive(source.service,archivePath);

 const widenedChildDef="kind TEXT NOT NULL CHECK(kind IN ('asset','contact','customerAccount')), id TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY(kind,id), FOREIGN KEY(kind,id) REFERENCES parents(kind,id) ON DELETE CASCADE";
 const childShapes=[
  ['swapped', [
   'DROP TRIGGER child_delete',
   `CREATE TABLE child_revisions_next (${widenedChildDef})`,
   'INSERT INTO child_revisions_next SELECT * FROM child_revisions',
   'DROP TABLE child_revisions',
   'ALTER TABLE child_revisions_next RENAME TO child_revisions',
   'CREATE TRIGGER child_delete AFTER DELETE ON parents BEGIN DELETE FROM child_revisions WHERE kind=OLD.kind AND id=OLD.id; END',
  ]],
  ['copied', [
   'DROP TRIGGER child_delete',
   'CREATE TABLE child_revisions_copy AS SELECT rowid AS saved_rowid, kind, id, rev FROM child_revisions',
   'DROP TABLE child_revisions',
   `CREATE TABLE child_revisions (${widenedChildDef})`,
   'INSERT INTO child_revisions(rowid, kind, id, rev) SELECT saved_rowid, kind, id, rev FROM child_revisions_copy',
   'DROP TABLE child_revisions_copy',
   'CREATE TRIGGER child_delete AFTER DELETE ON parents BEGIN DELETE FROM child_revisions WHERE kind=OLD.kind AND id=OLD.id; END',
  ]],
 ];
 for(const [label,statements] of childShapes) {
  const dest=await connect('child-'+label,[base,{name:'0002_widen_child.sql',statements}]);
  await importArchive(dest.service,archivePath);
  assert.deepEqual((await dest.db.prepare('SELECT kind,id,label FROM parents ORDER BY kind,id').all()).results,[
   {kind:'asset',id:'a1',label:'Lift 1'},{kind:'asset',id:'a2',label:'Lift 2'},{kind:'contact',id:'c1',label:'Pat'},
  ],label);
  assert.deepEqual((await dest.db.prepare('SELECT kind,id,rev FROM child_revisions ORDER BY id').all()).results,[
   {kind:'asset',id:'a1',rev:1},{kind:'asset',id:'a2',rev:2},
  ],label);
  await dest.db.exec("INSERT INTO parents VALUES('customerAccount','ca1','Acme'); INSERT INTO child_revisions VALUES('customerAccount','ca1',1)");
  await assert.rejects(dest.db.exec("INSERT INTO child_revisions VALUES('other','x1',1)"),/CHECK constraint/);
 }

 // Rename-first 4-statement rebuild (Blotter shape) restores when nothing else references the table,
 // and is refused if another table holds even a NO ACTION FK or cross-table trigger on it.
 const renameInit={name:'0001_rename.sql',statements:[
  "CREATE TABLE clients(id TEXT PRIMARY KEY)",
  "CREATE TABLE erasures(id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('job','invoice')), client_id TEXT REFERENCES clients(id))",
 ]};
 const renameSrc=await connect('rename-src',[renameInit]),renameArchive=join(root,'rename.rer');
 await renameSrc.db.exec("INSERT INTO clients VALUES('cl1'); INSERT INTO erasures VALUES('e1','job','cl1')");
 await exportArchive(renameSrc.service,renameArchive);
 const renameWiden={name:'0002_rename_widen.sql',statements:[
  'ALTER TABLE erasures RENAME TO erasures_old',
  "CREATE TABLE erasures(id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('job','invoice','efile_auth')), client_id TEXT REFERENCES clients(id))",
  'INSERT INTO erasures SELECT * FROM erasures_old',
  'DROP TABLE erasures_old',
 ]};
 const renameDest=await connect('rename-dest',[renameInit,renameWiden]);
 await importArchive(renameDest.service,renameArchive);
 assert.deepEqual((await renameDest.db.prepare('SELECT id,kind,client_id FROM erasures').all()).results,[{id:'e1',kind:'job',client_id:'cl1'}]);
 assert.deepEqual((await renameDest.db.prepare('SELECT id FROM clients').all()).results,[{id:'cl1'}]);

 const renameRefInit={name:'0001_rename_ref.sql',statements:[
  ...renameInit.statements,
  'CREATE TABLE erasure_notes(id TEXT PRIMARY KEY, erasure_id TEXT REFERENCES erasures(id))',
 ]};
 const renameRefSrc=await connect('rename-ref-src',[renameRefInit]),renameRefArchive=join(root,'rename-ref.rer');
 await renameRefSrc.db.exec("INSERT INTO clients VALUES('cl1'); INSERT INTO erasures VALUES('e1','job','cl1')");
 await exportArchive(renameRefSrc.service,renameRefArchive);
 const renameRefDest=await connect('rename-ref-dest',[renameRefInit,renameWiden]);
 await assert.rejects(importArchive(renameRefDest.service,renameRefArchive),/schema_mismatch:migration_data:0002_rename_widen\.sql/);

 // Parent-side rebuilds MUST stay refused for any ON DELETE or ON UPDATE action
 // (both 4-statement and 5-statement shapes, archived or excluded child, and self-referencing FKs).
 const parentActions=[
  ['on_delete_cascade','ON DELETE CASCADE'],
  ['on_delete_set_null','ON DELETE SET NULL'],
  ['on_delete_set_default','ON DELETE SET DEFAULT'],
  ['on_update_cascade','ON UPDATE CASCADE'],
  ['on_update_set_null','ON UPDATE SET NULL'],
  ['on_update_set_default','ON UPDATE SET DEFAULT'],
 ];
 for(const [tag,clause] of parentActions) {
  const init={name:'0001_parent.sql',statements:[
   "CREATE TABLE hubs(id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('a','b')))",
   `CREATE TABLE spokes(id TEXT PRIMARY KEY, hub_id TEXT DEFAULT 'fallback' REFERENCES hubs(id) ${clause})`,
  ]};
  const pSrc=await connect('p-src-'+tag,[init]),pArc=join(root,`p-${tag}.rer`);
  await pSrc.db.exec("INSERT INTO hubs VALUES('h1','a'); INSERT INTO spokes VALUES('s1','h1')");
  await exportArchive(pSrc.service,pArc);
  const widenSwapped={name:'0002_parent_rebuild.sql',statements:[
   "CREATE TABLE hubs_next(id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('a','b','c')))",
   'INSERT INTO hubs_next SELECT * FROM hubs',
   'DROP TABLE hubs',
   'ALTER TABLE hubs_next RENAME TO hubs',
  ]};
  const widenCopied={name:'0002_parent_rebuild.sql',statements:[
   'CREATE TABLE hubs_copy AS SELECT rowid AS saved_rowid, id, kind FROM hubs',
   'DROP TABLE hubs',
   "CREATE TABLE hubs(id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('a','b','c')))",
   'INSERT INTO hubs(rowid, id, kind) SELECT saved_rowid, id, kind FROM hubs_copy',
   'DROP TABLE hubs_copy',
  ]};
  for(const [shape,mig] of [['swapped',widenSwapped],['copied',widenCopied]]) {
   const pDest=await connect(`p-dest-${tag}-${shape}`,[init,mig]);
   await assert.rejects(importArchive(pDest.service,pArc),/schema_mismatch:migration_data:0002_parent_rebuild\.sql/,`${tag}:${shape}`);
   assert.equal(await pDest.db.prepare('SELECT count(*) AS n FROM hubs').first('n'),0);
  }
 }

 // Excluded child with ON DELETE CASCADE must also refuse rebuilding its parent.
 const exclPolicy={product:'fkchild-rebuild',excludeTables:['oa_sessions']};
 const exclInit={name:'0001_excl.sql',statements:[
  "CREATE TABLE tenants(id TEXT PRIMARY KEY, plan TEXT NOT NULL CHECK(plan IN ('free','pro')))",
  'CREATE TABLE oa_sessions(id TEXT PRIMARY KEY, tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE)',
 ]};
 const exclSrc=await connect('excl-src',[exclInit],exclPolicy),exclArc=join(root,'excl.rer');
 await exclSrc.db.exec("INSERT INTO tenants VALUES('t1','free')");
 await exportArchive(exclSrc.service,exclArc);
 const exclDest=await connect('excl-dest',[exclInit,{name:'0002_tenants.sql',statements:[
  "CREATE TABLE tenants_next(id TEXT PRIMARY KEY, plan TEXT NOT NULL CHECK(plan IN ('free','pro','scale')))",
  'INSERT INTO tenants_next SELECT * FROM tenants',
  'DROP TABLE tenants',
  'ALTER TABLE tenants_next RENAME TO tenants',
 ]}],exclPolicy);
 await assert.rejects(importArchive(exclDest.service,exclArc),/schema_mismatch:migration_data:0002_tenants\.sql/);

 // Self-referencing ON DELETE CASCADE must stay refused (DROP TABLE would cascade into _next).
 const selfInit={name:'0001_self.sql',statements:[
  "CREATE TABLE nodes(id TEXT PRIMARY KEY, parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind='a'))",
 ]};
 const selfSrc=await connect('self-src',[selfInit]),selfArc=join(root,'self.rer');
 await selfSrc.db.exec("INSERT INTO nodes VALUES('root',NULL,'a'),('leaf','root','a')");
 await exportArchive(selfSrc.service,selfArc);
 const selfDest=await connect('self-dest',[selfInit,{name:'0002_self.sql',statements:[
  "CREATE TABLE nodes_next(id TEXT PRIMARY KEY, parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('a','b')))",
  'INSERT INTO nodes_next SELECT * FROM nodes',
  'DROP TABLE nodes',
  'ALTER TABLE nodes_next RENAME TO nodes',
 ]}],{product:'fkchild-rebuild'});
 await assert.rejects(importArchive(selfDest.service,selfArc),/schema_mismatch:migration_data:0002_self\.sql/);

 // Row-changing / non-CHECK rebuilds and keyless rebuilds without rowid stay refused.
 for(const [label,statements] of [
  ['filtered', [
   'DROP TRIGGER child_delete',
   `CREATE TABLE child_revisions_next (${widenedChildDef})`,
   "INSERT INTO child_revisions_next SELECT * FROM child_revisions WHERE id='a1'",
   'DROP TABLE child_revisions',
   'ALTER TABLE child_revisions_next RENAME TO child_revisions',
   'CREATE TRIGGER child_delete AFTER DELETE ON parents BEGIN DELETE FROM child_revisions WHERE kind=OLD.kind AND id=OLD.id; END',
  ]],
  ['transformed', [
   'DROP TRIGGER child_delete',
   `CREATE TABLE child_revisions_next (${widenedChildDef})`,
   'INSERT INTO child_revisions_next(kind,id,rev) SELECT kind,id,rev+1 FROM child_revisions',
   'DROP TABLE child_revisions',
   'ALTER TABLE child_revisions_next RENAME TO child_revisions',
   'CREATE TRIGGER child_delete AFTER DELETE ON parents BEGIN DELETE FROM child_revisions WHERE kind=OLD.kind AND id=OLD.id; END',
  ]],
  ['or_ignore', [
   'DROP TRIGGER child_delete',
   `CREATE TABLE child_revisions_next (${widenedChildDef})`,
   'INSERT OR IGNORE INTO child_revisions_next SELECT * FROM child_revisions',
   'DROP TABLE child_revisions',
   'ALTER TABLE child_revisions_next RENAME TO child_revisions',
   'CREATE TRIGGER child_delete AFTER DELETE ON parents BEGIN DELETE FROM child_revisions WHERE kind=OLD.kind AND id=OLD.id; END',
  ]],
  ['added_column', [
   'DROP TRIGGER child_delete',
   "CREATE TABLE child_revisions_next (kind TEXT NOT NULL CHECK(kind IN ('asset','contact')), id TEXT NOT NULL, rev INTEGER NOT NULL, note TEXT, PRIMARY KEY(kind,id), FOREIGN KEY(kind,id) REFERENCES parents(kind,id) ON DELETE CASCADE)",
   'INSERT INTO child_revisions_next(kind,id,rev) SELECT kind,id,rev FROM child_revisions',
   'DROP TABLE child_revisions',
   'ALTER TABLE child_revisions_next RENAME TO child_revisions',
   'CREATE TRIGGER child_delete AFTER DELETE ON parents BEGIN DELETE FROM child_revisions WHERE kind=OLD.kind AND id=OLD.id; END',
  ]],
  ['narrowed_check', [
   'DROP TRIGGER child_delete',
   "CREATE TABLE child_revisions_next (kind TEXT NOT NULL CHECK(kind='contact'), id TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY(kind,id), FOREIGN KEY(kind,id) REFERENCES parents(kind,id) ON DELETE CASCADE)",
   'INSERT INTO child_revisions_next SELECT * FROM child_revisions',
   'DROP TABLE child_revisions',
   'ALTER TABLE child_revisions_next RENAME TO child_revisions',
   'CREATE TRIGGER child_delete AFTER DELETE ON parents BEGIN DELETE FROM child_revisions WHERE kind=OLD.kind AND id=OLD.id; END',
  ]],
 ]) {
  const bad=await connect('bad-'+label,[base,{name:'0002_bad.sql',statements}]);
  await assert.rejects(importArchive(bad.service,archivePath),/schema_mismatch:migration_data:0002_bad\.sql|CHECK constraint/,label);
  assert.equal(await bad.db.prepare('SELECT count(*) AS n FROM child_revisions').first('n'),0,label);
 }

 // Keyless populated table still requires explicit rowid round trip.
 const keylessInit={name:'0001_keyless.sql',statements:[
  "CREATE TABLE entries(code TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('old','kept')))",
 ]};
 const kSrc=await connect('k-src',[keylessInit]),kArc=join(root,'keyless.rer');
 await kSrc.db.exec("INSERT INTO entries(rowid,code,kind) VALUES(-11,'alpha','old'),(4,'beta','kept'),(29,'gamma','old')");
 await exportArchive(kSrc.service,kArc);
 const kNoRowid=await connect('k-no-rowid',[keylessInit,{name:'0002_k.sql',statements:[
  "CREATE TABLE entries_next(code TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('old','kept','new')))",
  'INSERT INTO entries_next SELECT * FROM entries',
  'DROP TABLE entries',
  'ALTER TABLE entries_next RENAME TO entries',
 ]}]);
 await assert.rejects(importArchive(kNoRowid.service,kArc),/schema_mismatch:migration_data:0002_k\.sql/);
 const kWithRowid=await connect('k-with-rowid',[keylessInit,{name:'0002_k.sql',statements:[
  "CREATE TABLE entries_next(code TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('old','kept','new')))",
  'INSERT INTO entries_next(rowid,code,kind) SELECT rowid,code,kind FROM entries',
  'DROP TABLE entries',
  'ALTER TABLE entries_next RENAME TO entries',
 ]}]);
 await importArchive(kWithRowid.service,kArc);
 assert.deepEqual((await kWithRowid.db.prepare('SELECT rowid,code,kind FROM entries ORDER BY rowid').all()).results,[
  {rowid:-11,code:'alpha',kind:'old'},{rowid:4,code:'beta',kind:'kept'},{rowid:29,code:'gamma',kind:'old'},
 ]);
}
