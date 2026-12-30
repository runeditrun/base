import { join } from 'node:path';
import { assert, hash } from './validation.mjs';
import { regularBytes } from './artifact.mjs';
import { assertMigrationSqlSafe } from './sql-safety.mjs';
import { sqlTokens } from './sql-tokens.mjs';
import { ledger, createLedger, readLedger, recorded } from './migration-ledger.mjs';
import { applyPending } from './migration-batches.mjs';
import { ledgerTables, migrateOwnerLedger, ownerLedgerName } from './owner-ledgers.mjs';
/** `ledgers`: the database's owner migration ledger tables, which no migration may name. */
export function validateMigrations(migrations, { ledgers = [] } = {}) {
  let previous = '';
  for (const migration of migrations) {
    assert(/^[0-9]+_[a-zA-Z0-9_-]+\.sql$/.test(migration.name) && migration.name > previous, 'migration-order-or-name'); previous = migration.name;
    assert(typeof migration.sql === 'string' && migration.sql.trim() && hash(migration.sql) === migration.sha256 && migration.sql.length <= 512000, 'invalid-migration-bytes');
    assertMigrationSqlSafe(migration.sql, ledgers);
    assert(sqlTokens(migration.sql).length > 0, 'invalid-migration-bytes');
    assert(migration.rewrites === undefined || Array.isArray(migration.rewrites) && migration.rewrites.every(rewrite => /^[a-f0-9]{64}$/.test(rewrite?.from ?? '') && rewrite.from !== migration.sha256 && typeof rewrite.reason === 'string' && rewrite.reason.trim()), 'invalid-migration-rewrite');
  }
}
/** A planned database's migrations: its core list and each owner ledger's, every list ordered and checked on its own. */
export function validateDatabaseMigrations(item) {
  const ledgers = ledgerTables(item);
  validateMigrations(item.migrations, { ledgers });
  assert(item.ownerMigrations === undefined || Array.isArray(item.ownerMigrations) && item.ownerMigrations.length > 0
    && new Set(ledgers.map(name => name.toLowerCase())).size === ledgers.length, 'invalid-owner-migrations');
  for (const group of item.ownerMigrations ?? []) {
    assert(ownerLedgerName(group?.ledger) && Object.keys(group).sort().join() === 'ledger,migrations' && Array.isArray(group.migrations) && group.migrations.length > 0, 'invalid-owner-migrations');
    assert(group.migrations.every(migration => migration.rewrites === undefined), 'invalid-migration-rewrite');
    validateMigrations(group.migrations, { ledgers });
  }
}
/** The core migrations, then each owner ledger in declared order (deploy-kit README, Owner migration ledgers). */
export async function migrateDatabase(api, id, item, options = {}) {
  const core = await migrate(api, id, item.migrations, { ...options, ledgers:ledgerTables(item) });
  const owners = [], earlier = [ledger];
  for (const group of item.ownerMigrations ?? []) {
    owners.push(await migrateOwnerLedger(api, id, group, { apply:options.apply ?? true, earlier:[...earlier], query,
      onApplying:(name, index, total) => options.onApplying?.(`${name} in ${group.ledger}`, index, total, index, name) }));
    earlier.push(group.ledger);
  }
  return { core, owners };
}
const rewriteKeys = ['migration','from','to','reason','reviewed'];
/** A seed's reviewed rewrites of already released migrations, from
 * migrations/rewrites.json: { version: 1, rewrites: [{ migration, from, to,
 * reason, reviewed: true }] }. `from` is the released bytes' SHA-256, `to` the
 * current bytes'. Each named migration then also accepts an applied row holding
 * `from`; the ledger keeps that row as applied. Any other change stays refused. */
export async function readMigrationRewrites(product) {
  const text = await regularBytes(join(product,'migrations/rewrites.json'),1024*1024).then(String,error => { if (error.code === 'ENOENT') return undefined; throw error; });
  if (text === undefined) return [];
  let declaration; try { declaration = JSON.parse(text); } catch { throw new Error('invalid-migration-rewrites'); }
  assert(declaration?.version === 1 && Object.keys(declaration).every(key => ['version','rewrites'].includes(key)) && Array.isArray(declaration.rewrites) && declaration.rewrites.length <= 1000, 'invalid-migration-rewrites');
  for (const item of declaration.rewrites) {
    assert(item && Object.keys(item).every(key => rewriteKeys.includes(key)) && /^[0-9]+_[a-zA-Z0-9_-]+\.sql$/.test(item.migration ?? '') && /^[a-f0-9]{64}$/.test(item.from ?? '') && /^[a-f0-9]{64}$/.test(item.to ?? '') && item.from !== item.to
      && typeof item.reason === 'string' && item.reason.trim() && item.reason.length <= 1000, 'invalid-migration-rewrites');
    assert(item.reviewed === true, 'unreviewed-migration-rewrite');
  }
  assert(new Set(declaration.rewrites.map(item => `${item.migration} ${item.from}`)).size === declaration.rewrites.length, 'invalid-migration-rewrites');
  return declaration.rewrites;
}
/** Attach declared rewrites to the migrations they name. A record must name a
 * migration in the list (unless `partial`, for a list that is one of several)
 * and its `to` must be that migration's current bytes. */
export function withRewrites(migrations, rewrites, { partial = false } = {}) {
  for (const item of rewrites) {
    const migration = migrations.find(x => x.name === item.migration);
    assert(migration || partial, 'unknown-migration-rewrite');
    if (migration) assert(migration.sha256 === item.to, 'migration-rewrite-mismatch');
  }
  return migrations.map(migration => {
    const declared = rewrites.filter(item => item.migration === migration.name);
    return declared.length ? { ...migration, rewrites: declared.map(({ from, reason }) => ({ from, reason })) } : migration;
  });
}
/** `readOnly`: the SQL only selects, so one without an answer is asked again. */
export async function query(api, id, sql, {readOnly = false} = {}) {
  const rows = await api.request(`/d1/database/${id}/query`,{method:'POST',body:{sql},...(readOnly ? {readOnly} : {})});
  assert(Array.isArray(rows) && rows.length > 0 && rows.every(x => x.success === true && Array.isArray(x.results)), 'd1-query-failed');
  return rows;
}
/** `locked`: the caller holds the install's deploy lock (owner.mjs withStateLock). */
export async function migrate(api, id, migrations, { apply = true, upgrade = apply, locked = false, ledgers = [], onApplying, onReadback } = {}) {
  validateMigrations(migrations, { ledgers });
  const { applied, pending, transition, exists, claimed, claimedFrom } = await readLedger(api, id, migrations, query, { rewritten:locked });
  assert(apply || pending.length === 0,'pending-migrations');
  if (apply && pending.length) api.reserveMigrationRequests?.(id, pending.length);
  if (transition && upgrade) {
    await api.importSql(id, transition);
    const verified = await readLedger(api, id, migrations, query);
    assert(!verified.transition && verified.applied.length === applied.length, 'migration-readback-mismatch');
  }
  if (pending.length && !exists) await query(api,id,createLedger);
  if (pending.length) {
    await applyPending(api, id, pending, {
      query: async sql => (await query(api, id, sql))[0].results,
      claimed, claimedFrom, locked, onApplying,
    });
    onReadback?.();
    // By name and bytes: rows applied after ones that sort above them keep their ids.
    const rows = (await query(api,id,`SELECT name, sha256, state FROM ${ledger}`,{readOnly:true}))[0].results, final = new Map(rows.map(x => [x.name, x]));
    assert(rows.length === migrations.length && final.size === rows.length && migrations.every(x => final.get(x.name)?.state === 'applied' && recorded(final.get(x.name), x)), 'migration-readback-mismatch');
  }
  return { applied:pending.map(x => x.name), retried:claimed ? [pending[0].name] : [], history:migrations.map(({name,sha256}) => ({name,sha256})) };
}
