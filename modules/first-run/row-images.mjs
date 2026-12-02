import { sha256 } from '../portability/hash.mjs';
import { all, quote } from '../portability/storage.mjs';

export const firstRunRows = 'rer_first_run_rows';
export const createFirstRunRows = `CREATE TABLE IF NOT EXISTS ${firstRunRows} (
 run TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, fingerprints TEXT NOT NULL, PRIMARY KEY(run, name))`;

export async function firstRunColumns(db, name) {
 const columns = await all(db, 'SELECT name, pk FROM pragma_table_xinfo(?) WHERE hidden != 1 ORDER BY cid', name);
 if (!columns.length) return [];
 const names = columns.map(column => column.name);
 if (columns.some(column => column.pk)) return names;
 const rowid = ['rowid', '_rowid_', 'oid'].find(alias => !names.some(column => column.toLowerCase() === alias));
 return rowid ? [...names, rowid] : [];
}

// Use SQLite's stored values without rounding integers through JS or losing
// embedded zero bytes (SQLite quote() truncates text at the first zero byte).
export const firstRunImage = columns => `json_array(${columns.map(name => {
 const column = quote(name);
 return `typeof(${column}) || ':' || CASE typeof(${column})
  WHEN 'text' THEN hex(CAST(${column} AS BLOB))
  WHEN 'blob' THEN hex(${column})
  WHEN 'real' THEN printf('%!.26g', ${column})
  ELSE quote(${column}) END`;
}).join(',')})`;

export const firstRunFingerprint = (columns, image) => sha256(JSON.stringify([columns, image]));
