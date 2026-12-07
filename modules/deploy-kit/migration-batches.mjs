import { ledger, literal } from './migration-ledger.mjs';
import { assertRetryable } from './migration-retry.mjs';
import { sqlTokens } from './sql-tokens.mjs';

// Bound both import work and the amount to replay after a provider rollback.
// A file is indivisible. The import transport enforces its own file-size cap.
const maxBytes = 512 * 1024, maxStatements = 1000;
const transactionWords = ['deferrable', 'last_insert_rowid', 'total_changes', 'changes'];
const sensitive = tokens => tokens.some(t => transactionWords.includes(t.value.toLowerCase()));

function entry(migration) {
  const { sql, name, sha256 } = migration;
  const tokens = sqlTokens(sql);
  const terminator = token => token.kind === 'symbol' && token.value === ';';
  // End a trailing line comment even when the last statement already has its terminator.
  const terminated = terminator(tokens.at(-1));
  const source = sql + (terminated ? '\n' : '\n; ');
  const insert = `INSERT INTO ${ledger}(name,sha256,state) VALUES (${literal(name)},${literal(sha256)},'applied');`;
  const batchSql = source + insert;
  return { migration, source, batchSql, bytes: Buffer.byteLength(batchSql) + 1,
    // Trigger-body terminators overestimate the count and never split the trigger.
    statements: tokens.filter(terminator).length + (terminated ? 1 : 2),
    sensitive: sensitive(tokens), isolated: tokens.some(t => t.kind === 'word' && /^(?:pragma|temp|temporary)$/i.test(t.value)) };
}

function* batches(entries, claimed, separate) {
  let group = [], bytes = 0, statements = 0;
  for (const item of entries) {
    const alone = separate || item.isolated || (claimed && item === entries[0]);
    if (group.length && (alone || bytes + item.bytes > maxBytes || statements + item.statements > maxStatements)) {
      yield group;
      group = []; bytes = 0; statements = 0;
    }
    if (alone) { yield [item]; continue; }
    group.push(item); bytes += item.bytes; statements += item.statements;
  }
  if (group.length) yield group;
}

// An existing deferred FK may be exercised by ordinary INSERTs in later files.
// Preserve commit boundaries when a migration or installed schema needs them.
async function needsSeparateImports(query, entries) {
  if (entries.length < 2 || entries.some(item => item.sensitive)) return true;
  // A late or concurrent import must collide on the ledger name for every row.
  const uniqueName = await query(`SELECT 1 FROM pragma_index_list('${ledger}') AS idx
    JOIN pragma_index_info(idx.name) AS col WHERE idx."unique" = 1 AND idx.partial = 0
    GROUP BY idx.name HAVING count(*) = 1 AND max(col.name) = 'name' LIMIT 1`);
  if (!uniqueName.length) return true;
  // Match whole words so ordinary names such as ticket_handle_changes do not
  // force every subsequent upgrade into separate imports.
  const conditions = transactionWords.map(word => `lower(sql) GLOB '*[^a-z0-9_]${word}[^a-z0-9_]*'`);
  return (await query(`SELECT 1 FROM sqlite_master WHERE ${conditions.join(' OR ')} LIMIT 1`)).length > 0;
}

async function applied(query, group) {
  try {
    const rows = await query(`SELECT name, sha256, state FROM ${ledger}`);
    const byName = new Map(rows.map(row => [row.name, row]));
    return byName.size === rows.length && group.every(({migration}) => {
      const row = byName.get(migration.name);
      return row?.state === 'applied' && row.sha256 === migration.sha256;
    });
  } catch { return false; }
}

// A legacy claim can outlive the caller. Keep its original effect proof, rewrite
// handling and release rules. Single-file imports also retain their diagnostics.
async function applyOne(api, id, item, {query, claimed, claimedFrom, locked}) {
  const {migration, source} = item;
  const name = literal(migration.name), sha = literal(migration.sha256);
  if (claimed) await assertRetryable(query, migration);
  else await query(`INSERT INTO ${ledger}(name,sha256,state) VALUES (${name},${sha},'applying')`);
  const done = claimedFrom
    ? `UPDATE ${ledger} SET sha256=${sha}, state='applied' WHERE name=${name} AND sha256=${literal(claimedFrom)} AND state='applying'`
    : `UPDATE ${ledger} SET state='applied' WHERE name=${name} AND sha256=${sha}`;
  try {
    await api.importSql(id, `${source}${done};`);
  } catch (error) {
    if (error.importNotActive && await applied(query, [item])) return;
    error.migration ??= migration.name;
    if (locked && !claimed && (error.importRolledBack || error.importUnstarted)) {
      try {
        await query(`DELETE FROM ${ledger} WHERE name=${name} AND sha256=${sha} AND state='applying'`);
        error.claimReleased = !(await query(`SELECT name FROM ${ledger} WHERE name=${name}`)).length;
      } catch { /* No confirmed release. */ }
    }
    throw error;
  }
}

/** `onApplied(name)` runs once per member migration, only after the import that committed it resolved.
 * `checkpoint(offset)` with `renewalDue()` may pause between confirmed top-level batches: never inside
 * the rollback bisection, and never before an ambiguous first claim has been proven. */
export async function applyPending(api, id, pending, options) {
  const entries = pending.map(entry);
  const separate = await needsSeparateImports(options.query, entries);
  const confirmed = group => { for (const { migration } of group) options.onApplied?.(migration.name); };
  async function apply(group, offset) {
    const first = group[0].migration.name, last = group.at(-1).migration.name;
    options.onApplying?.(first, offset + 1, pending.length, offset + group.length, last);
    if (group.length === 1) {
      await applyOne(api, id, group[0], { ...options,
        claimed: offset === 0 && options.claimed, claimedFrom: offset === 0 && options.claimedFrom });
      return confirmed(group);
    }
    // Each unique ledger insert and all the migration SQL commit in one import.
    // Even a late ingest racing a rerun cannot commit the same data change twice.
    try {
      await api.importSql(id, group.map(item => item.batchSql).join('\n'));
    } catch (error) {
      if (error.importNotActive && await applied(options.query, group)) return confirmed(group);
      if (!error.importRolledBack) {
        error.migrationBatch = { first, last };
        throw error;
      }
      // Only a confirmed rollback permits subdivision. Commit the good prefix
      // and let the single-file path report the first failing migration.
      const mid = Math.floor(group.length / 2);
      await apply(group.slice(0, mid), offset);
      return apply(group.slice(mid), offset + mid);
    }
    confirmed(group);
  }
  let offset = 0;
  for (const group of batches(entries, options.claimed, separate)) {
    // A claim an earlier attempt left is never paused on: its proof runs first.
    if (!(options.claimed && offset === 0) && options.checkpoint && options.renewalDue?.()) await options.checkpoint(offset);
    await apply(group, offset);
    offset += group.length;
  }
}
