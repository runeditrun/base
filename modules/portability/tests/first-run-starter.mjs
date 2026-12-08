import assert from 'node:assert/strict';
import { withFirstRun } from '../../first-run/index.mjs';
import { requireEmptyTables } from '../restore-empty.mjs';
import { createFirstRunRows } from '../first-run-rows.mjs';
import { bundle, database, stage } from './regression-helpers.mjs';

const ddl = [
 'CREATE TABLE collections(id TEXT PRIMARY KEY, title TEXT NOT NULL)',
 'CREATE TABLE pages(id TEXT PRIMARY KEY, collection_id TEXT REFERENCES collections(id), title TEXT NOT NULL)',
 'CREATE TABLE imports(id TEXT PRIMARY KEY)',
 'CREATE TABLE oa_auth_settings(singleton INTEGER PRIMARY KEY, idp_sign_in INTEGER NOT NULL, generation INTEGER NOT NULL DEFAULT 0, first_setup INTEGER NOT NULL DEFAULT 0)',
 'CREATE TABLE agent_door_state(id INTEGER PRIMARY KEY, envelope TEXT, local_document TEXT, local_revision INTEGER NOT NULL DEFAULT 0, local_paused INTEGER NOT NULL DEFAULT 0, decision_lock TEXT, decision_until INTEGER)',
];
const policy = { product: 'starter-fixture' };
const starter = (title, collectionId = 'handbook') => ({
 whenEmpty: ['imports'],
 rows: [
  { table: 'collections', values: { id: 'handbook', title: 'Handbook' } },
  { table: 'pages', values: { id: 'opening', collection_id: collectionId, title } },
 ],
});
const pages = async db => (await db.prepare('SELECT title FROM pages ORDER BY id').all()).results.map(row => row.title);
const fixtureWorker = declaration => withFirstRun({
 async fetch(request, { DB }) { return Response.json(await pages(DB)); },
}, { starter: declaration });
const open = async (worker, DB, path = '/app', env = {}) =>
 (await worker.fetch(new Request(`https://starter.example.test${path}`), { DB, ...env })).json();

async function freshAndUpgrade(t) {
 const { db } = await database(t, ddl, policy);
 await db.prepare('INSERT INTO oa_auth_settings VALUES (1,0,0,1)').run();
 const initial = fixtureWorker(starter('Getting started'));
 const parallel = fixtureWorker(starter('Getting started'));
 assert.deepEqual(await Promise.all([open(initial, db, '/health'), open(parallel, db, '/health')]),
  [['Getting started'], ['Getting started']]);
 assert.deepEqual(await open(initial, db), ['Getting started']);
 await requireEmptyTables({ db, policy });

 await db.prepare("UPDATE pages SET title='Our handbook'").run();
 const upgrade = fixtureWorker(starter('Improved starter'));
 assert.deepEqual(await open(upgrade, db), ['Our handbook']);
 await assert.rejects(requireEmptyTables({ db, policy }), /target_not_empty:pages/);

 await db.batch(['DELETE FROM pages', 'DELETE FROM collections'].map(sql => db.prepare(sql)));
 assert.deepEqual(await open(fixtureWorker(starter('Another revision')), db), []);
}

async function failureAndExisting(t) {
 const [{ db }, { db: existing }] = await Promise.all([database(t, ddl, policy), database(t, ddl, policy)]);
 const initial = fixtureWorker(starter('Getting started'));
 assert.deepEqual(await open(initial, db, '/app', { RER_DEMO: '1' }), []);
 await assert.rejects(open(fixtureWorker(starter('Broken starter', 'missing')), db, '/health'), /could not install/);
 assert.equal((await db.prepare('SELECT count(*) AS count FROM collections').first()).count, 0);
 assert.deepEqual(await open(initial, db, '/health'), ['Getting started']);

 await existing.prepare("INSERT INTO imports VALUES ('existing-company-import')").run();
 const undeclared = fixtureWorker({ rows: starter('Getting started').rows });
 assert.deepEqual(await open(undeclared, existing, '/health'), []);
 assert.equal(await existing.prepare('SELECT id FROM imports').first('id'), 'existing-company-import');
 await existing.prepare('DELETE FROM imports').run();
 assert.deepEqual(await open(fixtureWorker(starter('Again')), existing), []);
}

export async function verifyFirstRunStarter(t) {
 await freshAndUpgrade(t);
 await failureAndExisting(t);
 await archiveCustody(t);
 await nativeBoundaries(t);
 await wideSchemaAndBootstrap(t);
 await migratedSet(t);
}

async function wideSchemaAndBootstrap(t) {
 const additional = Array.from({ length: 150 }, (_, index) => `CREATE TABLE product_${index}(id INTEGER)`);
 const settings = ['CREATE TABLE app_settings(id INTEGER PRIMARY KEY, label TEXT, enabled INTEGER, origin TEXT NOT NULL)',
  "INSERT INTO app_settings VALUES (1,'Default',0,lower(hex(randomblob(16))))",
  "ALTER TABLE app_settings ADD COLUMN tone TEXT NOT NULL DEFAULT 'Plain'",
  'ALTER TABLE app_settings ADD COLUMN daily INTEGER DEFAULT TRUE',
  'CREATE TABLE app_calendar(id INTEGER PRIMARY KEY, opened TEXT NOT NULL DEFAULT CURRENT_DATE)'];
 const declaration = { ...starter('Getting started'), bootstrap: [
  { table: 'app_settings', values: { id: 1, label: 'Default', enabled: 0 }, generated: ['origin'] },
  { table: 'app_calendar', values: { id: 1 } },
 ] };
 // A value the owner sets to today equals the clock default evaluated at first health.
 const edits = ["UPDATE app_settings SET label='default'", "UPDATE app_settings SET tone='Owner tone'",
  'UPDATE app_settings SET daily=2', 'UPDATE agent_door_state SET local_paused=1', 'UPDATE oa_auth_settings SET idp_sign_in=1',
  'INSERT INTO app_calendar VALUES (1, CURRENT_DATE)'];
 const [fresh, ...edited] = await Promise.all([[...additional, ...settings], ...edits.map(() => settings)].map(async extra => {
  const { db } = await database(t, [...ddl, ...extra], policy);
  await db.batch(["INSERT INTO agent_door_state(id) VALUES (1)", 'INSERT INTO oa_auth_settings VALUES (1,0,0,0)'].map(sql => db.prepare(sql)));
  return db;
 }));
 assert.deepEqual(await open(fixtureWorker(declaration), fresh, '/health'), ['Getting started']);
 for (const [index, db] of edited.entries()) {
  await db.prepare(edits[index]).run();
  const before = await db.prepare('SELECT * FROM app_settings, agent_door_state, oa_auth_settings').first();
  assert.deepEqual(await open(fixtureWorker(declaration), db, '/health'), [], edits[index]);
  assert.deepEqual(await db.prepare('SELECT * FROM app_settings, agent_door_state, oa_auth_settings').first(), before);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM rer_first_run_rows').first('n'), 0);
 }
}

async function migratedSet(t) {
 const { db } = await database(t, [...ddl, 'CREATE TABLE profiles(code TEXT COLLATE NOCASE, enabled INTEGER DEFAULT TRUE)'], policy);
 const declaration = { ...starter('Getting started'), bootstrap: ['Staff', 'Guest'].map(code =>
  ({ table: 'profiles', values: { code } })) };
 const cases = [
  { codes: ['Guest', 'Staff'], installed: true },
  { codes: [] }, { codes: ['Staff'] }, { codes: ['Staff', 'Guest', 'Other'] },
  { codes: ['staff', 'Guest'] }, { codes: ['Staff', 'Staff'] },
  { codes: ['Staff', 'Other'], bootstrap: [declaration.bootstrap[0], declaration.bootstrap[0]] },
 ];
 for (const { codes, installed, bootstrap = declaration.bootstrap } of cases) {
  for (const code of codes) await db.prepare('INSERT INTO profiles(code) VALUES (?)').bind(code).run();
  const expected = installed ? ['Getting started'] : [];
  assert.deepEqual(await open(fixtureWorker({ ...declaration, bootstrap }), db, '/health'), expected);
  assert.deepEqual((await db.prepare('SELECT code FROM profiles ORDER BY rowid').all()).results.map(row => row.code), codes);
  await db.batch(['DELETE FROM profiles', 'DELETE FROM pages', 'DELETE FROM collections',
   'DELETE FROM rer_first_run', 'DELETE FROM rer_first_run_rows'].map(sql => db.prepare(sql)));
 }
}

async function archiveCustody(t) {
 const [source, fresh, used] = await Promise.all([database(t, ddl, policy), database(t, ddl, policy), database(t, ddl, policy)]);
 const initial = fixtureWorker(starter('Getting started'));
 await open(initial, source.db);
 const populated = await bundle(source.service);
 await source.db.batch(['DELETE FROM pages', 'DELETE FROM collections'].map(sql => source.db.prepare(sql)));
 const empty = await bundle(source.service);
 const restore = async (target, archive) => {
  await requireEmptyTables({ db: target.db, policy });
  const id = await stage(target.service, archive);
  const result = await target.service.imports.finalize(id, { archiveHash: archive.closing.archiveHash });
  assert.equal(result.phase, 'complete');
 };
 await restore(fresh, empty);
 // A restore adds no first-run table to an installation that has none, so a seed
 // whose own inventory names every table can export again after an import. Its
 // completed job keeps any later starter, and a pre-starter restore, from applying.
 assert.equal(await fresh.db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name GLOB 'rer_first_run*'").first('n'), 0);
 assert.deepEqual(await open(fixtureWorker(starter('After the upgrade')), fresh.db, '/health'), []);
 assert.deepEqual(await open(initial, fresh.db, '/health'), []);
 await open(initial, used.db);
 await used.db.batch(['DELETE FROM pages', 'DELETE FROM collections'].map(sql => used.db.prepare(sql)));
 await restore(used, populated);
 assert.deepEqual(await open(initial, used.db), ['Getting started']);
 await assert.rejects(restore(used, empty), /target_not_empty/);
 assert.deepEqual(await pages(used.db), ['Getting started']);
}

async function nativeBoundaries(t) {
 const [constrained, triggered, bookkeeping] = await Promise.all([
  database(t, ['CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT NOT NULL ON CONFLICT IGNORE)'], policy),
  database(t, [...ddl, 'CREATE TABLE counter(value INTEGER)',
   'CREATE TRIGGER record_page AFTER INSERT ON pages BEGIN UPDATE counter SET value=value+1; END'], policy),
  database(t, [...ddl, createFirstRunRows,
   "CREATE TRIGGER fail_provenance BEFORE INSERT ON rer_first_run_rows BEGIN SELECT RAISE(ABORT,'synthetic failure'); END"], policy),
 ]);
 const note = title => withFirstRun({ fetch() { return new Response('ready'); } },
  { starter: { rows: [{ table: 'notes', values: { id: 1, title } }] } });
 const health = (worker, DB) => worker.fetch(new Request('https://starter.example.test/health'), { DB });
 await assert.rejects(health(note(null), constrained.db), /could not install/);
 assert.equal((await health(note('Guide'), constrained.db)).status, 200);
 assert.equal(await constrained.db.prepare('SELECT count(*) AS n FROM notes').first('n'), 1);
 const missing = withFirstRun({ fetch() { return new Response('ready'); } },
  { starter: { rows: [{ table: 'missing', values: { id: 1 } }] } });
 await assert.rejects(health(missing, constrained.db), /no such table/);

 const unsafe = fixtureWorker(starter('Unsafe trigger'));
 await assert.rejects(open(unsafe, triggered.db), /could not install/);
 assert.deepEqual(await pages(triggered.db), []);
 await triggered.db.prepare('INSERT INTO counter VALUES (5)').run();
 assert.deepEqual(await open(unsafe, triggered.db), []);
 assert.equal(await triggered.db.prepare('SELECT value FROM counter').first('value'), 5);
 assert.deepEqual(await pages(triggered.db), []);

 const mailFirst = withFirstRun({
  async email(message, { DB }) { return pages(DB); },
 }, { starter: starter('Getting started') });
 await assert.rejects(mailFirst.email({}, { DB: bookkeeping.db }), /could not install/);
 assert.deepEqual(await pages(bookkeeping.db), []);
 await bookkeeping.db.prepare('DROP TRIGGER fail_provenance').run();
 assert.deepEqual(await mailFirst.email({}, { DB: bookkeeping.db }), ['Getting started']);
 await requireEmptyTables({ db: bookkeeping.db, policy });
}
