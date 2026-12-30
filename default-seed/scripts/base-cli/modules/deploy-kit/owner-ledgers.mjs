import { assert } from './validation.mjs';
import { ledger as coreLedger, literal } from './migration-ledger.mjs';
import { migrationSource } from './migration-batches.mjs';

// Owner migration ledgers: a seed's further SQL directories, each applied after the core
// migrations into its own permanent table, exactly as Base's deployment/owner-migrations.mjs
// applies them through `wrangler d1 migrations apply` with `migrations_table` set. The table is
// Wrangler's (id, name, applied_at) and a row names a file by its file name, so an installation
// keeps one history whichever runner applied a file, and Base's archives read it unchanged
// (modules/portability/owner-history.mjs).

const reserved = new Set([coreLedger, '_rer_deploy_migrations', 'rer_migrations']);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const localDirectory = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !value.startsWith('/') && !value.includes('\\')
  && !/[\x00-\x1f]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..');
/** A ledger table a seed may name: an SQL identifier that is not a controller or provider table. */
export const ownerLedgerName = value => typeof value === 'string' && value.length <= 64 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)
  && !reserved.has(value.toLowerCase()) && !/^(?:sqlite_|_cf_)/i.test(value);
/** Exactly the table Wrangler (and so Base's owner-migrations runner) creates. */
export const createOwnerLedger = table => `CREATE TABLE IF NOT EXISTS "${table}"(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`;

/** deploy.json d1[].ownerMigrations: [{directory, ledger}], a local directory and a ledger table each, none repeated
 * (ledgers compare as SQLite names do, case-insensitively). */
export function validateOwnerMigrations(d1 = []) {
  const ledgers = new Set(), directories = new Set();
  for (const item of d1) {
    if (item?.ownerMigrations === undefined) continue;
    assert(Array.isArray(item.ownerMigrations) && item.ownerMigrations.length > 0 && item.ownerMigrations.length <= 8, 'invalid-owner-migrations');
    for (const entry of item.ownerMigrations) {
      assert(record(entry) && Object.keys(entry).sort().join() === 'directory,ledger' && localDirectory(entry.directory), 'invalid-owner-migrations');
      assert(ownerLedgerName(entry.ledger), 'invalid-owner-migration-ledger');
      assert(!ledgers.has(entry.ledger.toLowerCase()) && !directories.has(entry.directory), 'duplicate-owner-migration-ledger');
      ledgers.add(entry.ledger.toLowerCase()); directories.add(entry.directory);
    }
  }
}

/** Every ledger table a database's SQL must leave alone: the controller's and the declared owner ledgers. */
export const ledgerTables = item => (item.ownerMigrations ?? []).map(group => group.ledger);

const ownerShape = columns => columns.length === 3 && columns[0].name === 'id' && Number(columns[0].pk) === 1
  && columns[1].name === 'name' && columns[2].name === 'applied_at';

// A row's applied_at orders it against the other ledgers of the database when an archive merges them
// (equal timestamps across ledgers carry no order there), so each row is stamped at least a second after
// every row of the ledgers applied before it in this database, and never before its own ledger's last row.
function appliedAt(table, earlier) {
  const after = earlier.map(name => `(SELECT strftime('%Y-%m-%d %H:%M:%S', max(applied_at), '+1 second') FROM "${name}")`);
  return `max(${['CURRENT_TIMESTAMP', `(SELECT max(applied_at) FROM "${table}")`, ...after].map(term => `coalesce(${term}, '')`).join(', ')})`;
}

/** Apply one owner ledger's pending files in name order, each file and its ledger row in one atomic import, as Wrangler
 * applies them. `earlier`: ledger tables of this database applied before this one (the core ledger first). A ledger row
 * naming a file this build lacks, or a ledger in another shape, is refused before any write. */
export async function migrateOwnerLedger(api, id, {ledger:table, migrations}, {apply = true, earlier = [], query, onApplying} = {}) {
  assert(ownerLedgerName(table), 'invalid-owner-migration-ledger');
  const read = async sql => (await query(api, id, sql, {readOnly:true}))[0].results;
  const tables = new Set((await read(`SELECT name FROM sqlite_master WHERE type='table' AND name IN (${[table, ...earlier].map(literal).join(',')})`)).map(row => row.name));
  const exists = tables.has(table);
  const names = new Set(migrations.map(migration => migration.name));
  let applied = [];
  if (exists) {
    assert(ownerShape(await read(`SELECT name, pk FROM pragma_table_info('${table}') ORDER BY cid`)), 'invalid-migration-ledger');
    applied = (await read(`SELECT name FROM "${table}" ORDER BY id`)).map(row => row.name);
    const unknown = applied.find(name => !names.has(name));
    if (unknown !== undefined) throw Object.assign(new Error('changed-owner-migration-history'), {detail:`Its owner migration ledger ${table} records ${String(unknown).replace(/[^\w. -]/g, '?').slice(0, 120)}, which this build does not have. rer never re-applies or drops an applied owner migration: deploy a commit whose ${table} files include it.`});
  }
  const pending = migrations.filter(migration => !applied.includes(migration.name));
  assert(apply || pending.length === 0, 'pending-migrations');
  if (!pending.length) return {ledger:table, applied:[], history:migrations.map(({name,sha256}) => ({name,sha256}))};
  api.reserveMigrationRequests?.(id, pending.length);
  if (!exists) await query(api, id, createOwnerLedger(table));
  const stamp = appliedAt(table, earlier.filter(name => tables.has(name)));
  for (const [index, migration] of pending.entries()) {
    onApplying?.(migration.name, index + 1, pending.length);
    try {
      await api.importSql(id, `${migrationSource(migration.sql)}INSERT INTO "${table}"(name, applied_at) VALUES (${literal(migration.name)}, ${stamp});`);
    } catch (error) {
      // A lost answer: the file and its row commit together, so the row proves it ran.
      if (error.importNotActive && (await read(`SELECT name FROM "${table}" WHERE name=${literal(migration.name)}`)).length) continue;
      error.migration ??= migration.name;
      error.ledger = table;
      throw error;
    }
  }
  const final = (await read(`SELECT name FROM "${table}" ORDER BY id`)).map(row => row.name);
  assert(final.length === migrations.length && migrations.every(migration => final.includes(migration.name)), 'migration-readback-mismatch');
  return {ledger:table, applied:pending.map(migration => migration.name), history:migrations.map(({name,sha256}) => ({name,sha256}))};
}
