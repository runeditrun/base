import { assert, hash } from './validation.mjs';
import { ledgerShapeQuery, migrationLedgerShape, literal } from './migration-ledger.mjs';
import { migrationSource } from './migration-batches.mjs';
import { query, validateDatabaseMigrations } from './migrations.mjs';

// One ordered, append-only owner ledger. No adoption, rewriting, batching,
// retry of claims or subdivision on a provider error in a maintenance window.
export function heldMigrations(api, receipt, item, artifact) {
  validateDatabaseMigrations(item);
  const {binding,migrations} = item;
  const {id} = receipt.resources.d1[0];
  const prior = receipt.migrations[0];
  const history = migrations.map(({name,sha256}) => ({name,sha256}));
  const start = prior.history.length, end = history.length;
  assert(start > 0 && receipt.migrations.length === 1 && prior.binding === binding && !prior.ledger &&
    !item.ownerMigrations && hash(prior.history) === hash(history.slice(0,start)) &&
    hash(artifact.migrations) === hash(migrations.map(row => ({...row,binding}))), 'held-prefix-mismatch');
  const read = async sql => (await query(api,id,sql))[0].results;
  async function verify(count, schemas) {
    assert(Number.isSafeInteger(count) && count >= start && count <= end, 'invalid-held-prefix');
    assert(migrationLedgerShape(await read(ledgerShapeQuery)).shape === 'kit' &&
      !(await read("SELECT name FROM sqlite_schema WHERE lower(name) IN ('rer_migrations','_rer_deploy_migrations')")).length,
    'held-ledger-ambiguous');
    const rows = await read('SELECT name, sha256, state FROM d1_migrations ORDER BY id');
    assert(rows.length === count && rows.every(({state,name,sha256},i) =>
      state === 'applied' && name === history[i].name && sha256 === history[i].sha256), 'held-history-mismatch');
    const objects = await read('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name');
    assert(hash(objects) === schemas[count-start], 'held-schema-mismatch');
  }
  async function apply(client, index) {
    const {name,sha256,sql} = migrations[index];
    await client.importSql(id, migrationSource(sql) +
      `INSERT INTO d1_migrations(name,sha256,state) VALUES (${literal(name)},${literal(sha256)},'applied');`);
  }
  const record = {binding, history, applied:history.slice(start).map(row => row.name), retried:[]};
  return {start, end, verify, apply, record};
}
