import { identifier } from '../portability/bookkeeping.mjs';
import { all, quote } from '../portability/storage.mjs';

// Only these defaults say what an omitted column held when the row was created.
const literalDefault = /^(?:null|true|false|[+-]?(?:\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|0x[0-9a-f]+)|x?'(?:[^']|'')*')$/i;

export function rowEntries(values) {
 const entries = Object.entries(values);
 if (!entries.length || entries.some(([, value]) => value !== null && typeof value !== 'string' && !Number.isFinite(value))) {
  throw new Error('First-run starter rows require column values that are strings, finite numbers or null.');
 }
 return entries;
}

export function bootstrapRow(values, generated = []) {
 if (!Array.isArray(generated) || generated.some(column => typeof column !== 'string' || !column)) {
  throw new Error('First-run bootstrap generated fields must be column names.');
 }
 const entries = rowEntries(values);
 const declared = new Map(entries.map(([column, value]) => [identifier(column), value]));
 const skipped = new Set(generated.map(identifier));
 if (declared.size !== entries.length || [...skipped].some(column => declared.has(column))) {
  throw new Error('Each first-run bootstrap column needs one declared value or a generated field.');
 }
 return { declared, generated: skipped };
}

// Base's migrations write these operational singletons. 0036 deletes the
// untouched agent-door placeholder from 0034; the owner claim's trigger writes
// the provider settings row, whose first_setup tracks only that claim's setup.
export const baseSingletons = new Map([
 ['agent_door_state', [bootstrapRow({ id: 1, envelope: null, local_document: null, local_revision: 0,
  local_paused: 0, decision_lock: null, decision_until: null })]],
 ['oa_auth_settings', [bootstrapRow({ singleton: 1, idp_sign_in: 0, generation: 0 }, ['first_setup'])]],
]);

// Balance the per-column comparisons for SQLite's expression-depth limit.
function conjunction(parts, from = 0, to = parts.length) {
 if (to === from + 1) return parts[from];
 const mid = Math.floor((from + to) / 2);
 return `(${conjunction(parts, from, mid)} AND ${conjunction(parts, mid, to)})`;
}

// Compare under the column's storage affinity. A decimal default on a TEXT
// column has two migration-dependent spellings and needs an explicit string.
const holds = (stored, initial) => `(${stored} COLLATE BINARY IS ${initial}
  AND (typeof(${stored}) IS typeof(${initial})
   OR (${stored} = CAST(${stored} AS TEXT) AND NOT (typeof(${stored}) IS 'text' AND typeof(${initial}) IS 'real'))))`;

const sameColumns = (a, b) => a.size === b.size && [...a.keys()].every(key => b.has(key));

// Returns the condition that records a skip. A table name may itself be
// "initial", so always qualify the native table separately from the CTE.
export async function bootstrapGuard(db, name, rows) {
 const columns = await all(db, 'SELECT name, dflt_value FROM pragma_table_info(?) ORDER BY cid', name);
 const { declared, generated } = rows[0];
 if (rows.some(row => !sameColumns(declared, row.declared) || !sameColumns(generated, row.generated))) {
  throw new Error(`First-run bootstrap rows for ${name} must declare the same value and generated columns.`);
 }
 const actual = new Set(columns.map(column => identifier(column.name)));
 if (!columns.length || [...declared.keys(), ...generated].some(column => !actual.has(column))) return null;
 const table = `main.${quote(name)}`;
 const scalars = [], matches = [], keys = [];
 for (const column of columns) {
  const key = identifier(column.name);
  if (generated.has(key)) continue;
  let initial;
  if (declared.has(key)) {
   initial = `json_extract(value, '$[${keys.length}]')`;
   keys.push(key);
  } else {
   initial = (column.dflt_value ?? 'NULL').trim();
   if (!literalDefault.test(initial)) {
    // An omitted clock or other computed default makes a populated table
    // ambiguous. An empty table also fails a required multi-row declaration.
    return { sql: rows.length === 1 ? `EXISTS (SELECT 1 FROM ${table})` : '1', params: [] };
   }
  }
  const alias = `d${scalars.length}`;
  // Select each scalar independently, so "IS TRUE" cannot become a truth test.
  scalars.push(`(${initial}) AS ${alias}`);
  matches.push(holds(`stored.${quote(column.name)}`, `initial.${alias}`));
 }
 const params = [JSON.stringify(rows.map(row => keys.map(key => row.declared.get(key))))];
 const expected = `WITH initial AS (SELECT ${scalars.join(', ')} FROM json_each(?3))`;
 const match = conjunction(matches);
 const stored = `${table} AS stored`;
 if (rows.length === 1) {
  return { sql: `EXISTS (SELECT 1 FROM ${table} LIMIT 1 OFFSET 1)
    OR EXISTS (${expected} SELECT 1 FROM ${stored}, initial WHERE NOT (${match}))`, params };
 }
 // A bijection is required even when affinity or a generated column could
 // make two descriptions match the same physical row. Never accept a subset.
 return { sql: `CASE WHEN EXISTS (SELECT 1 FROM ${table} LIMIT 1 OFFSET ${rows.length}) THEN 1
   ELSE EXISTS (${expected}
    SELECT 1 FROM initial WHERE (SELECT count(*) FROM ${stored} WHERE ${match}) != 1
    UNION ALL
    SELECT 1 FROM ${stored} WHERE (SELECT count(*) FROM initial WHERE ${match}) != 1) END`, params };
}
