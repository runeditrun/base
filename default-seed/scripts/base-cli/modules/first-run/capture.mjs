import { asciiFold, sqliteTokens } from '../portability/sqlite-tokens.mjs';
import { statement } from '../portability/storage.mjs';
import { createFirstRunRows, firstRunColumns, firstRunFingerprint, firstRunImage, firstRunRows } from '../portability/first-run-rows.mjs';

function insertion(sql) {
 let tokens;
 try { tokens = sqliteTokens(sql); } catch { return; }
 const words = tokens.map(token => token.type === 'keyword' ? asciiFold(token.text) : token.text);
 if (words[0] !== 'insert') return;
 const into = words[1] === 'or' && words[2] === 'ignore' ? 3 : 1;
 const target = tokens[into + 1];
 if (words[into] !== 'into' || !['identifier', 'quoted-identifier', 'keyword'].includes(target?.type) || words[into + 2] === '.') return;
 // These forms can update existing rows or already have a result contract.
 if (words.some(word => ['update', 'returning'].includes(word))) return;
 const last = words.at(-1) === ';' ? tokens.at(-2) : tokens.at(-1);
 if (words.slice(0, -1).includes(';')) return;
 const delimiter = target.text[0];
 const name = target.type === 'quoted-identifier'
  ? target.text.slice(1, -1).replaceAll(delimiter.repeat(2), delimiter)
  : target.text;
 return {name: asciiFold(name), sql: sql.slice(0, last.end)};
}

// The hook's submitted INSERT statements declare the rows it owns. Capture
// their RETURNING images in the same statement, before another request can
// change them. A lost acknowledgement leaves no evidence to waive a refusal.
export function captureFirstRun(db) {
 const prepared = new WeakMap(), columnsByTable = new Map(), fingerprints = new Map();
 const prepare = (sql, values = []) => {
  const native = statement(db, sql, ...values), insert = insertion(sql);
  const wrapped = new Proxy(native, {
   get(target, key) {
    if (key === 'bind') return (...bindings) => prepare(sql, bindings);
    if (key === 'run' && insert) return async () => (await batch([wrapped]))[0];
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
   },
  });
  prepared.set(wrapped, {native, values, insert});
  return wrapped;
 };
 async function batch(statements) {
  const writes = await Promise.all(statements.map(async submitted => {
   const entry = prepared.get(submitted);
   if (!entry?.insert) return {native: entry?.native ?? submitted};
   const {name, sql} = entry.insert;
   if (!columnsByTable.has(name)) columnsByTable.set(name, firstRunColumns(db, name));
   const columns = await columnsByTable.get(name);
   if (!columns.length) return {native: entry.native};
   return {name, columns, native: statement(db, `${sql} RETURNING ${firstRunImage(columns)} AS rer_first_run_image`, ...entry.values)};
  }));
  const results = await db.batch(writes.map(write => write.native));
  return Promise.all(results.map(async (result, index) => {
   const {name, columns} = writes[index];
   if (!name || !result.results.length) return result;
   const hashes = await Promise.all(result.results.map(row => firstRunFingerprint(columns, row.rer_first_run_image)));
   if (!fingerprints.has(name)) fingerprints.set(name, []);
   fingerprints.get(name).push(...hashes);
   return {...result, results: []};
  }));
 }
 return {
  binding: new Proxy(db, {
   get(target, key) {
    if (key === 'prepare') return prepare;
    if (key === 'batch') return batch;
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
   },
  }),
  async seal(hash, marker) {
   if (!fingerprints.size) return marker.run();
   return db.batch([
    db.prepare(createFirstRunRows),
    ...Array.from(fingerprints, ([name, hashes]) => statement(db,
     `INSERT OR IGNORE INTO ${firstRunRows} VALUES(?,?,?)`, hash, name, JSON.stringify(hashes))),
    marker,
   ]);
  },
 };
}
