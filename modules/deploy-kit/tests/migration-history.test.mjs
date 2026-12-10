import test from 'node:test';
import assert from 'node:assert/strict';
import { migrate } from '../migrations.mjs';
import { cloudflare } from '../provider.mjs';
import { hash } from '../validation.mjs';
import { providerFixture } from './provider-fixture.mjs';

const named = (name, sql) => ({ name, sql, sha256: hash(sql) });
const table = (name, columns = 'id TEXT PRIMARY KEY') => `CREATE TABLE ${name}(${columns});`;
// Shaped like a real seed's history: a release applied through 180, then a release
// that adds eleven migrations, nine of them sorting below rows already applied.
const released = [
  named('0001_accounts.sql', table('accounts')),
  named('0002_contacts.sql', table('contacts', 'id TEXT PRIMARY KEY, email TEXT, proof TEXT')),
  named('0003_notes.sql', table('notes', 'id TEXT PRIMARY KEY, contact TEXT, body TEXT, read_at TEXT')),
  named('124_note_read_index.sql', 'CREATE INDEX notes_read ON notes(read_at);'),
  named('125_contact_proof.sql', table('contact_proofs', 'contact TEXT PRIMARY KEY, proved_at TEXT')),
  named('129_owner_alerts.sql', table('owner_alerts')),
  named('180_account_security.sql', table('account_factors', 'account TEXT PRIMARY KEY, secret TEXT')),
];
const added = [
  named('124_contact_proof_guard.sql', "CREATE TRIGGER contact_proof_guard BEFORE UPDATE OF proof ON contacts WHEN NEW.proof IS NULL BEGIN SELECT RAISE(ABORT, 'proof kept'); END;"),
  named('126_restore_erasure.sql', table('erasures')),
  named('130_tickets.sql', table('tickets', 'id TEXT PRIMARY KEY, contact TEXT, status TEXT')),
  named('131_ticket_views.sql', 'CREATE VIEW open_tickets AS SELECT id FROM tickets WHERE status = \'open\';'),
  named('132_ticket_erasure.sql', 'ALTER TABLE erasures ADD COLUMN ticket TEXT;'),
  named('170_knowledge.sql', table('articles')),
  named('171_surveys.sql', table('surveys')),
  named('181_note_subjects.sql', 'ALTER TABLE notes ADD COLUMN subject TEXT;'),
  named('182_kit_retirement.sql', 'DROP TABLE owner_alerts;'),
  named('190_step_up.sql', table('step_ups')),
  named('191_ticket_history.sql', 'ALTER TABLE tickets ADD COLUMN conversation TEXT;'),
];
const sorted = list => [...list].sort((a, b) => a.name < b.name ? -1 : 1);
const current = sorted([...released, ...added]);

async function install(t, migrations) {
  const fixture = providerFixture();
  t.after(() => fixture.close());
  const api = cloudflare(fixture);
  const { uuid: id } = await api.request('/d1/database', { method: 'POST', body: { name: 'history-proof' } });
  const db = fixture.state.databases.at(-1).db;
  if (migrations) await migrate(api, id, migrations);
  const ledger = () => db.prepare('SELECT name,sha256,state FROM d1_migrations ORDER BY id').all().map(row => ({ ...row }));
  const schema = () => db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT IN ('d1_migrations','sqlite_sequence') ORDER BY type,name").all().map(row => ({ ...row }));
  return { fixture, api, id, db, ledger, schema };
}

test('an upgrade adding migrations that sort below applied ones applies exactly the missing ones, by name, and the next deploy has nothing to do; a first install imports alone only the files that read earlier statements or defer constraints', async t => {
  const { fixture, api, id, ledger, schema } = await install(t, released);
  const before = ledger();
  const imports = [];
  const observing = { ...api, importSql: async (id, sql) => { imports.push(sql); await api.importSql(id, sql); } };
  const result = await migrate(observing, id, current);
  assert.ok(imports.length < added.length, 'one import carries multiple pending files');
  assert.deepEqual(result.applied, added.map(x => x.name), 'pending is the build\'s unapplied migrations in name order');
  assert.deepEqual(ledger(), [...before, ...added.map(({ name, sha256 }) => ({ name, sha256, state: 'applied' }))], 'applied rows keep their ids; new rows follow');
  const fresh = await install(t, current);
  assert.deepEqual(schema(), fresh.schema(), 'the upgraded schema is a fresh install\'s');
  const writes = fixture.state.writes.length;
  assert.deepEqual((await migrate(api, id, current)).applied, [], 'the ledger it wrote is accepted as is');
  assert.equal(fixture.state.writes.length, writes);
  const later = [named('127_contact_merge.sql', table('merges')), named('192_audit.sql', table('audits'))];
  assert.deepEqual((await migrate(api, id, sorted([...current, ...later]))).applied, later.map(x => x.name), 'and the next release applies past it');

  // An installed deferred FK must still hold at the end of each file on upgrade.
  const first = named('01_schema.sql', 'CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(id INTEGER REFERENCES parent DEFERRABLE INITIALLY DEFERRED);');
  const deferred = await install(t, [first]);
  deferred.db.exec('PRAGMA foreign_keys=ON');
  await assert.rejects(migrate(deferred.api, deferred.id, [first,
    named('02_child.sql', 'INSERT INTO child VALUES(1);'),
    named('03_parent.sql', 'INSERT INTO parent VALUES(1);')
  ], {locked:true}), error => error.migration === '02_child.sql');
  assert.equal(deferred.db.prepare('SELECT count(*) AS n FROM child').get().n, 0);
  assert.equal(deferred.db.prepare('SELECT count(*) AS n FROM d1_migrations').get().n, 1);

  // A first install groups around the files that need their own import; an upgrade imports each pending file alone.
  const set = [
    named('01_items.sql', table('items', 'id INTEGER PRIMARY KEY, changes INTEGER')),
    named('02_audit.sql', table('audit', 'id INTEGER PRIMARY KEY, n INTEGER')),
    named('03_guard.sql', 'INSERT INTO audit(n) VALUES (1); DELETE FROM audit WHERE rowid=last_insert_rowid();'),
    named('04_notes.sql', table('notes')),
    named('05_tags.sql', table('tags')),
    named('06_one_row.sql', "CREATE TRIGGER items_one AFTER INSERT ON items BEGIN UPDATE audit SET n=n+1; SELECT CASE WHEN changes()>1 THEN RAISE(ABORT,'one row') END; END;"),
    named('07_labels.sql', table('labels')),
    named('08_item.sql', 'INSERT INTO items(id, changes) VALUES (1, 0);'),
  ];
  const run = async (installed, migrations) => {
    const proof = await install(t, installed);
    const imports = [];
    const observing = { ...proof.api, importSql: async (id, sql) => {
      imports.push(set.filter(m => sql.includes(`'${m.name}'`)).map(m => m.name.slice(0, 2)).join('+'));
      await proof.api.importSql(id, sql);
    } };
    await migrate(observing, proof.id, migrations, { locked: true });
    return { imports, ledger: proof.ledger(), schema: proof.schema() };
  };
  const firstInstall = await run(undefined, set);
  assert.deepEqual(firstInstall.imports, ['01+02', '03', '04+05', '06', '07', '08'], 'grouped around the two files, and alone after the trigger that calls changes()');
  const serial = await install(t);
  for (let end = 1; end <= set.length; end++) await migrate(serial.api, serial.id, set.slice(0, end), { locked: true });
  assert.deepEqual(firstInstall.ledger, serial.ledger(), 'the ledger one file at a time leaves');
  assert.deepEqual(firstInstall.schema, serial.schema(), 'the schema one file at a time leaves');
  const upgrade = await run(set.slice(0, 2), set);
  assert.deepEqual(upgrade.imports, ['03', '04', '05', '06', '07', '08'], 'an existing database keeps one import per pending file');
  assert.deepEqual(upgrade.ledger, firstInstall.ledger);
});

test('applied history this build does not record stays refused and writes nothing; a rolled-back claim on the next migration is retried; readback checks every name and digest', async t => {
  const { fixture, api, id, db, ledger } = await install(t, released);
  const claim = (migration, state = 'applying') => db.prepare('INSERT INTO d1_migrations(name,sha256,state) VALUES (?,?,?)').run(migration.name, migration.sha256, state);
  const refuses = async (migrations, label, claimed) => {
    const writes = fixture.state.writes.length, rows = ledger();
    await assert.rejects(migrate(api, id, migrations), error => error.message === 'changed-or-uncertain-migration-history' && error.unconfirmedClaim?.name === claimed, label);
    assert.equal(fixture.state.writes.length, writes, `${label}: nothing written`);
    assert.deepEqual(ledger(), rows);
  };
  await refuses(current.filter(x => x.name !== '129_owner_alerts.sql'), 'an applied name the build lacks');
  await refuses(current.map(x => x.name === '125_contact_proof.sql' ? named(x.name, `${x.sql}\n-- edited`) : x), 'changed bytes');
  const next = added[0];
  claim(added[5]);
  await refuses(current, 'a claim on a migration other than the build\'s first unapplied one', added[5].name);
  claim(next, 'applied');
  await refuses(current, 'an unconfirmed claim with applied rows after it');
  db.exec("DELETE FROM d1_migrations WHERE id > 7");
  // D1 rolled back the import of the next migration: its claim stays and its effects are absent.
  claim(next);
  const retried = await migrate(api, id, current);
  assert.deepEqual(retried.retried, [next.name]);
  assert.deepEqual(retried.applied, added.map(x => x.name));
  assert.ok(ledger().every(row => row.state === 'applied'));
  // The final readback fails on any name or digest it did not write.
  for (const [label, tamper] of [
    ['a changed digest', `UPDATE d1_migrations SET sha256='${hash('other')}' WHERE name='0002_contacts.sql'`],
    ['a lost row', "DELETE FROM d1_migrations WHERE name='0003_notes.sql'"],
    ['an unknown row', `INSERT INTO d1_migrations(name,sha256,state) VALUES ('199_unknown.sql','${hash('x')}','applied')`],
  ]) {
    const other = await install(t, released);
    const tampering = { ...other.api, importSql: async (target, sql) => {
      await other.api.importSql(target, sql);
      if (sql.includes(added.at(-1).name)) other.db.exec(tamper);
    } };
    await assert.rejects(migrate(tampering, other.id, current), /migration-readback-mismatch/, label);
  }

  // A lost batch reply and a late competing ingest cannot duplicate data on resume.
  for (const committed of [false, true]) {
    const { api, id, db, ledger } = await install(t, [named('01_table.sql', 'CREATE TABLE events(value TEXT);')]);
    const plan = [
      named('01_table.sql', 'CREATE TABLE events(value TEXT);'),
      named('02_first.sql', "INSERT INTO events VALUES ('first'); -- trailing comment"),
      named('03_second.sql', "INSERT INTO events VALUES ('second')"),
    ];
    let late;
    const lost = { ...api, importSql: async (id, sql) => {
      late = () => api.importSql(id, sql);
      if (committed) await late();
      throw new Error('lost ingest response');
    }};
    await assert.rejects(migrate(lost, id, plan), /lost ingest response/);
    assert.equal(ledger().length, committed ? 3 : 1);
    assert.deepEqual((await migrate(api, id, plan)).applied, committed ? [] : plan.slice(1).map(m => m.name));
    await assert.rejects(late(), /d1-import-failed/);
    assert.deepEqual(db.prepare('SELECT value FROM events ORDER BY rowid').all().map(x => x.value), ['first','second']);
    assert.deepEqual(ledger(), plan.map(({name, sha256}) => ({name, sha256, state:'applied'})));
  }
});
