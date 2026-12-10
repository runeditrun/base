import { ledger, literal } from './migration-ledger.mjs';
import { assertRetryable } from './migration-retry.mjs';
import { sqlTokens } from './sql-tokens.mjs';

// Bound both import work and the amount to replay after a provider rollback.
// A file is indivisible. The import transport enforces its own file-size cap.
const maxBytes = 512 * 1024, maxStatements = 1000;
const transactionWords = ['deferrable', 'last_insert_rowid', 'total_changes', 'changes'];
const sensitive = tokens => tokens.some(t => transactionWords.includes(t.value.toLowerCase()));
// What a first install keeps in its own import: a call that reads what ran before it, or a deferred constraint.
const calls = ['last_insert_rowid', 'total_changes', 'changes'];
const needsBoundary = tokens => tokens.some((t, i) => t.kind === 'word' && (t.value.toLowerCase() === 'deferrable'
  || calls.includes(t.value.toLowerCase()) && tokens[i + 1]?.kind === 'symbol' && tokens[i + 1].value === '('));

const terminator = token => token.kind === 'symbol' && token.value === ';';
/** A migration's SQL ready for a statement after it. It ends a trailing line comment even when the last statement
 * already has its terminator. */
export function migrationSource(sql, tokens = sqlTokens(sql)) {
  return sql + (terminator(tokens.at(-1)) ? '\n' : '\n; ');
}

function entry(migration) {
  const { sql, name, sha256 } = migration;
  const tokens = sqlTokens(sql);
  const terminated = terminator(tokens.at(-1));
  const source = migrationSource(sql, tokens);
  const insert = `INSERT INTO ${ledger}(name,sha256,state) VALUES (${literal(name)},${literal(sha256)},'applied');`;
  const batchSql = source + insert;
  return { migration, source, batchSql, bytes: Buffer.byteLength(batchSql) + 1,
    // Trigger-body terminators overestimate the count and never split the trigger.
    statements: tokens.filter(terminator).length + (terminated ? 1 : 2),
    sensitive: sensitive(tokens), boundary: needsBoundary(tokens), isolated: tokens.some(t => t.kind === 'word' && /^(?:pragma|temp|temporary)$/i.test(t.value)) };
}

// `plan.separate` is read as each file is reached, so a file applied earlier can end grouping for the rest.
function* batches(entries, claimed, plan) {
  let group = [], bytes = 0, statements = 0;
  for (const item of entries) {
    const alone = plan.separate || item.isolated || (plan.fresh && item.boundary) || (claimed && item === entries[0]);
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
// A first install reads the installed schema's statements for what needsBoundary names.
async function schemaNeedsBoundaries(query, fresh) {
  // Match whole words so ordinary names such as ticket_handle_changes do not
  // force every subsequent upgrade into separate imports.
  const conditions = transactionWords.map(word => `lower(sql) GLOB '*[^a-z0-9_]${word}[^a-z0-9_]*'`).join(' OR ');
  if (fresh) return (await query(`SELECT sql FROM sqlite_master WHERE ${conditions}`)).some(row => needsBoundary(sqlTokens(row.sql)));
  return (await query(`SELECT 1 FROM sqlite_master WHERE ${conditions} LIMIT 1`)).length > 0;
}

// An upgrade gives every pending file its own import when any of them is sensitive.
// A first install (an empty ledger) gives only the files needsBoundary names their own import;
// after each one commits, the schema it installed decides whether the rest still group.
async function importPlan(query, entries) {
  const sensitiveFiles = entries.some(item => item.sensitive);
  const fresh = entries.length > 1 && sensitiveFiles && !(await query(`SELECT 1 FROM ${ledger} LIMIT 1`)).length;
  if (entries.length < 2 || (sensitiveFiles && !fresh)) return { separate: true };
  // A late or concurrent import must collide on the ledger name for every row.
  const uniqueName = await query(`SELECT 1 FROM pragma_index_list('${ledger}') AS idx
    JOIN pragma_index_info(idx.name) AS col WHERE idx."unique" = 1 AND idx.partial = 0
    GROUP BY idx.name HAVING count(*) = 1 AND max(col.name) = 'name' LIMIT 1`);
  if (!uniqueName.length) return { separate: true };
  return { fresh, separate: await schemaNeedsBoundaries(query, fresh) };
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

export async function applyPending(api, id, pending, options) {
  const entries = pending.map(entry);
  const plan = await importPlan(options.query, entries);
  async function apply(group, offset) {
    const first = group[0].migration.name, last = group.at(-1).migration.name;
    options.onApplying?.(first, offset + 1, pending.length, offset + group.length, last);
    if (group.length === 1) {
      await applyOne(api, id, group[0], { ...options,
        claimed: offset === 0 && options.claimed, claimedFrom: offset === 0 && options.claimedFrom });
      return;
    }
    // Each unique ledger insert and all the migration SQL commit in one import.
    // Even a late ingest racing a rerun cannot commit the same data change twice.
    try {
      await api.importSql(id, group.map(item => item.batchSql).join('\n'));
    } catch (error) {
      if (error.importNotActive && await applied(options.query, group)) return;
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
  }
  let offset = 0;
  for (const group of batches(entries, options.claimed, plan)) {
    await apply(group, offset);
    offset += group.length;
    if (plan.fresh && group[0].boundary && !plan.separate) plan.separate = await schemaNeedsBoundaries(options.query, true);
  }
}
