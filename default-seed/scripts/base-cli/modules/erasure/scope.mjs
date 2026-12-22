import { all, statement, canonicalJson, quote } from './sql.mjs';
import { tableKeys, triggerRemoves } from './schema.mjs';

/** Temporary private scope, cleared atomically at completion. It lets a later
 * batch find new copies through parents that an earlier batch already deleted. */
export async function readScope(db, id) {
  return (await all(db, "SELECT table_name,key_json,row_json FROM rer_erasure_scope WHERE operation=? AND kind='graph'", id)).map(r => ({ table: r.table_name, key: JSON.parse(r.key_json), row: JSON.parse(r.row_json) }));
}
export async function scopeStatements(db, d, plan, id, entries = plan.entries, { whole = true } = {}) {
  const out = [];
  for (const { table, row, key } of entries) {
    out.push(statement(db, "INSERT OR IGNORE INTO rer_erasure_scope VALUES(?,'graph',?,?,?)", id, table, canonicalJson(key), canonicalJson(row)));
  }
  if (whole && d.root.redact && plan.root) {
    const identity = Object.fromEntries((d.root.redact.identityColumns ?? []).map(c => [c, plan.root.row[c]]));
    out.push(statement(db, "INSERT INTO rer_erasure_scope SELECT ?,'identity',?,?,? WHERE NOT EXISTS(SELECT 1 FROM rer_erasure_scope WHERE operation=? AND kind='identity')", id, d.root.table, canonicalJson(plan.subject), canonicalJson(identity), id));
  }
  return out;
}
const retainedRows = async (db, table) => {
  const { pk } = await tableKeys(db, table), key = pk.length === 1 ? quote(pk[0]) : null;
  // SQLite allows NULL in most primary keys, and a NULL is never above the highest key.
  return { exact: await triggerRemoves(db, table), pk, table: quote(table), last: key ? `max(${key})` : 'NULL', within: key ? ` WHERE (${key}>json_extract(s.row_json,'$.last')) IS NOT 1` : '' };
};
/** Retained tables hold the whole installation's history. A step deletes only
 * declared rows, so only a trigger could remove a retained one. A table that a
 * trigger deletes from is compared key by key, because a row added by the batch
 * could stand in for a lost one in a count. The others are counted when the batch
 * starts and again after its effects, up to the highest key, and no key is copied. */
export async function retainStatements(db, d, id) {
  const out = [statement(db, "DELETE FROM rer_erasure_scope WHERE operation=? AND kind='retain'", id)];
  for (const { table } of d.retain) {
    const rows = await retainedRows(db, table);
    out.push(rows.exact
      ? statement(db, `INSERT OR IGNORE INTO rer_erasure_scope SELECT ?,'retain',?,json_array(${rows.pk.map(quote).join(',')}),'{}' FROM ${rows.table}`, id, table)
      : statement(db, `INSERT INTO rer_erasure_scope SELECT ?,'retain',?,'{}',json_object('rows',count(*),'last',${rows.last}) FROM ${rows.table}`, id, table));
  }
  return out;
}
export async function retainedCondition(db, table) {
  const rows = await retainedRows(db, table), kept = "FROM rer_erasure_scope s WHERE s.operation=? AND s.kind='retain' AND s.table_name=?";
  return rows.exact
    ? `NOT EXISTS(SELECT 1 ${kept} AND NOT EXISTS(SELECT 1 FROM ${rows.table} t WHERE ${rows.pk.map((c, i) => `t.${quote(c)} IS json_extract(s.key_json,'$[${i}]')`).join(' AND ')}))`
    : `EXISTS(SELECT 1 ${kept} AND (SELECT count(*) FROM ${rows.table}${rows.within})>=json_extract(s.row_json,'$.rows'))`;
}
export async function readRedaction(db, id) {
  const rows = await all(db, "SELECT kind,row_json FROM rer_erasure_scope WHERE operation=? AND kind IN ('identity','redaction')", id);
  return Object.fromEntries(rows.map(r => [r.kind, JSON.parse(r.row_json)]));
}
export const forgetScope = (db, id) => statement(db, 'DELETE FROM rer_erasure_scope WHERE operation=?', id);
