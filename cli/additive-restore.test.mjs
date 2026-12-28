import { checkAdditivePutback } from './fixtures/additive-putback.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { portabilityFixture } from './fixtures/portability.mjs';
import { D1 } from '../modules/container/adapters/d1.mjs';
import { createPortability, editionSchemaIdentity } from '../modules/portability/index.mjs';
import { exportArchive, importArchive } from '../modules/portability/files.mjs';
import { migrationReplay } from '../modules/portability/migration-history.mjs';

const additive = `CREATE TABLE later_notes (id TEXT PRIMARY KEY, body TEXT NOT NULL);
ALTER TABLE computed_entries ADD COLUMN priority INTEGER NOT NULL DEFAULT 5;
CREATE INDEX computed_entries_priority ON computed_entries(priority);`;

// An owner's backup outlives the release that made it: later migrations that only
// add tables, defaulted columns or indexes must not strand it. Any other schema
// difference is still refused before anything is written.
test('an archive made before later additive migrations restores into the upgraded installation, over rows the migrations seed; other differences are refused', { timeout: 15 * 60_000 }, async t => {
 await checkAdditivePutback();
 await checkColumnCopyRestores(t);
 const seed = await portabilityFixture(t);
 const migration = name => join(seed.root, 'migrations/core', name);
 await seed.run(['export', '--output', 'exports/empty.rer']);
 await checkOwnerSession(seed);
 await checkPrivateExports(seed);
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
 assert.equal(occupied.find(event => event.event === 'error').code, 'restore_refused');
 assert.match(refusal,/target_not_empty/);
 for (const privatePath of [seed.root, 'settings.rer', process.env.HOME]) {
  if (privatePath) assert.ok(!refusal.includes(privatePath));
 }
 assert.doesNotMatch(refusal,/reset --yes/);
 assert.doesNotMatch(refusal,/app_settings/);
 assert.deepEqual((await seed.data(settings))[0].results, [{ key: 'currency', value: 'USD' }, { key: 'locale', value: 'en-AU' }, defaults[1]]);

 // Put the reviewed policy on an already migrated checkout. This path checks
 // a private SQLite copy before starting the workerd import. Reuse the clean
 // migrated installation that the refused newer archive leaves behind.
 await refused('exports/newer.rer', /migration_ledger:unknown:1001_index\.sql/);
 const directory = join(seed.root,'.wrangler/state/v3/d1/miniflare-D1DatabaseObject');
 const stores = (await readdir(directory)).filter(name=>/^[a-f0-9]{64}\.sqlite$/.test(name));
 assert.equal(stores.length,1);
 const measured = new D1(join(directory,stores[0]));
 let editionSchema;
 try { editionSchema = await editionSchemaIdentity(measured); }
 finally { await measured.close(); }
 const policyPath = join(seed.root,'src/core/platform/portability-policy.mjs');
 await writeFile(policyPath, (await readFile(policyPath,'utf8')) + `
portabilityPolicy.editionSchema = ${JSON.stringify(editionSchema)};
`);
 await seed.data('CREATE TABLE unexpected_subject_notes(subject TEXT)');
 const drift = await seed.run(['import','--input','exports/settings.rer','--yes'],4);
 assert.match(drift.find(event=>event.event==='error').message,/schema_mismatch:edition/);
 assert.equal((await seed.data('SELECT COUNT(*) AS n FROM rer_portability_jobs'))[0].results[0].n,0);
});

// The owner's session file is read from outside the checkout too, under the same checks.
async function checkOwnerSession(seed) {
 const outside = await mkdtemp(join(tmpdir(), 'rer-owner-session-')), session = join(outside, 'owner.session'), asked = [];
 const server = createServer((request, response) => { asked.push(request.headers.cookie); response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"code":"unauthorized"}}'); });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 const origin = `http://127.0.0.1:${server.address().port}`;
 const hosted = async (file, code) => (await seed.run(['export', '--target', 'remote', '--output', 'exports/hosted.rer', '--origin', origin, '--session-file', file], code)).find(event => event.event === 'error').message;
 try {
  await writeFile(session, 'owner=outside\n', { mode: 0o600 });
  for (const file of [session, relative(seed.root, session)]) {
   assert.match(await hosted(file, 1), /did not accept this session as its owner's/);
   assert.equal(asked.splice(0)[0], 'owner=outside');
  }
  await symlink(session, join(outside, 'link'));
  assert.match(await hosted(join(outside, 'link'), 4), /Symlink refused/);
  assert.match(await hosted(join(outside, 'absent'), 3), /Missing session file/);
  await chmod(session, 0o644);
  assert.match(await hosted(session, 4), /private file \(0600\)[^]*chmod 600/);
  assert.deepEqual(asked, []);
 } finally { server.close(); await rm(outside, { recursive: true, force: true }); }
}

// What an export creates is for the owner alone, also where the seed's own hosted-export script writes it.
async function checkPrivateExports(seed) {
 const adapter = join(seed.root, 'scripts/installer/local.mjs'), source = await readFile(adapter, 'utf8'), umask = process.umask(0o022);
 try {
  await writeFile(adapter, `${source}\ncommandAdapter.portability.hostedExport = ['node', 'scripts/hosted-copy.mjs'];\n`);
  await writeFile(join(seed.root, 'scripts/hosted-copy.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const file = process.argv[process.argv.indexOf('--out') + 1];
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, 'hosted data');
`);
  await seed.run(['export', '--target', 'remote', '--output', 'exports/hosted/copy.sql']);
  await writeFile(adapter, source);
  await seed.run(['export', '--output', 'exports/local/copy.rer']);
 } finally { process.umask(umask); }
 for (const name of ['hosted', 'hosted/copy.sql', 'local', 'local/copy.rer']) {
  assert.equal((await stat(join(seed.root, 'exports', name))).mode & 0o777, name.includes('/') ? 0o600 : 0o700, name);
 }
}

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
 const add='ALTER TABLE lines ADD COLUMN original_amount INTEGER',fill='UPDATE lines SET original_amount=amount';
 const trigger="CREATE TRIGGER adjust AFTER UPDATE ON lines BEGIN UPDATE quotes SET note='changed' WHERE id=NEW.quote_id; END";
 const upgraded=(name,...statements)=>connect(name,[initial,{name:'0002_fill.sql',statements}]);
 // A glued trigger belongs to its SQLite statement boundary. Restore the
 // historical result and verify that future writes still fire the trigger.
 const late=await upgraded('late',add,fill+'; '+trigger);
 await importArchive(late.service,path);
 assert.equal(await late.db.prepare('SELECT original_amount FROM lines').first('original_amount'),4200);
 const note=()=>late.db.prepare('SELECT note FROM quotes WHERE id=1').first('note');
 assert.equal(await note(),'design');
 await late.db.exec('UPDATE lines SET amount=4900');
 assert.equal(await note(),'changed');
 for(const [name,...statements] of [
  ['active',add,trigger+'; '+fill,'DROP TRIGGER adjust'],
  ['second',add,fill,trigger,fill],
  ['cascade','ALTER TABLE quotes ADD COLUMN previous_note TEXT','UPDATE quotes SET previous_note=note'],
  ['overwrite',add,fill+', amount=0'],
 ]) {
  const unsafe=await upgraded(name,...statements);
  await assert.rejects(importArchive(unsafe.service,path),/schema_mismatch:migration_data:0002_fill/);
  assert.equal(await unsafe.db.prepare('SELECT COUNT(*) AS n FROM lines').first('n'),0);
 }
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
