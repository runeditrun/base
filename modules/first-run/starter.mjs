import { identifier, platformTable } from '../portability/bookkeeping.mjs';
import { completedRestore, createFirstRunRows, firstRunColumns, firstRunImage, firstRunRows } from '../portability/first-run-rows.mjs';
import { all, quote, statement } from '../portability/storage.mjs';

const marker = 'starter-v1';
const uninitialized = 'NOT EXISTS (SELECT 1 FROM rer_first_run)';
const mark = 'INSERT INTO rer_first_run(hash, applied_at) SELECT ?, ?';
const claimed = 'EXISTS (SELECT 1 FROM rer_first_run WHERE hash = ?)';
const nativeTables = "SELECT lower(name) AS name, type FROM pragma_table_list WHERE schema='main' AND type IN ('table','virtual')";
const tableColumns = 'SELECT name, dflt_value FROM pragma_table_info(?) ORDER BY cid';
const tableDefinition = "SELECT sql FROM sqlite_schema WHERE type='table' AND lower(name) = ";
// A NULL, boolean, number, string or blob literal: the only defaults that state
// what an omitted column held. A clock or other computed default is evaluated
// again at first health and can equal a value the owner set.
const literalDefault = /^(?:null|true|false|[+-]?(?:\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|0x[0-9a-f]+)|x?'(?:[^']|'')*')$/i;
// A selected NULL violates the marker table's NOT NULL assertion and rolls
// back the D1 batch. A declined claim selects no rows and needs no assertion.
const assertClaim = (db, attempt, failure, ...values) =>
 statement(db, `${mark} WHERE ${claimed} AND (${failure})`, null, '', attempt, ...values);

export function starterPlan({ rows, whenEmpty = [], bootstrap = [] }) {
 if (!Array.isArray(rows) || !rows.length) throw new Error('First-run starter requires rows.');
 const tables = new Set(whenEmpty.map(tableName));
 const destinations = new Map();
 const inserts = rows.map(({ table, values }) => {
  const name = tableName(table);
  tables.add(name);
  const entries = rowEntries(values);
  if (!destinations.has(name)) destinations.set(name, { name, count: 0, columns: new Set() });
  const destination = destinations.get(name);
  destination.count++;
  for (const [column] of entries) destination.columns.add(identifier(column));
  const columns = entries.map(([column]) => quote(column)).join(', ');
  const parameters = entries.map(() => '?').join(', ');
  return {
   sql: `INSERT INTO ${quote(name)} (${columns}) SELECT ${parameters}
     WHERE ${claimed}`,
   values: entries.map(([, value]) => value),
  };
 });
 const defaults = new Map();
 for (const { table, values, generated } of bootstrap) {
  const name = tableName(table);
  if (tables.has(name) || defaults.has(name)) {
   throw new Error('Each first-run bootstrap singleton needs its own table outside starter destinations and empty guards.');
  }
  defaults.set(name, singleton(values, generated));
 }
 return { inserts, guards: [...tables], destinations: [...destinations.values()], defaults };
}

// A singleton is untouched only while every stored column holds its declared
// value, its column default when undeclared, or is a declared generated field.
function singleton(values, generated = []) {
 const entries = rowEntries(values);
 if (!Array.isArray(generated) || generated.some(column => typeof column !== 'string' || !column)) {
  throw new Error('First-run bootstrap generated fields must be column names.');
 }
 const declared = new Set(entries.map(([column]) => identifier(column)));
 const skipped = new Set(generated.map(identifier));
 if ([...skipped].some(column => declared.has(column))) {
  throw new Error('A first-run bootstrap column takes a declared value or is generated, not both.');
 }
 return { entries, generated: skipped };
}

// Base's migrations write these operational singletons. 0036 deletes the
// untouched agent-door placeholder from 0034; the owner claim's trigger writes
// the provider settings row, whose first_setup tracks only that claim's setup.
const baseSingletons = new Map([
 ['agent_door_state', singleton({ id: 1, envelope: null, local_document: null, local_revision: 0,
  local_paused: 0, decision_lock: null, decision_until: null })],
 ['oa_auth_settings', singleton({ singleton: 1, idp_sign_in: 0, generation: 0 }, ['first_setup'])],
]);

function rowEntries(values) {
 const entries = Object.entries(values);
 if (!entries.length || entries.some(([, value]) => value !== null && typeof value !== 'string' && !Number.isFinite(value))) {
  throw new Error('First-run starter rows require column values that are strings, finite numbers or null.');
 }
 return entries;
}

function tableName(name) {
 if (typeof name !== 'string' || !name || platformTable(name)) {
  throw new Error('First-run starter requires a native table name.');
 }
 return identifier(name);
}

async function nativeSchema(db, { guards, destinations, defaults }) {
 // Read first: the batch refuses unless every table shape read below still has this definition.
 const shaped = [...new Set([...destinations.map(({ name }) => name), ...defaults.keys(), ...baseSingletons.keys()])];
 const definitions = Object.fromEntries((await all(db, `SELECT lower(name) AS name, sql FROM sqlite_schema
   WHERE type='table' AND lower(name) IN (SELECT value FROM json_each(?))`, JSON.stringify(shaped))).map(({ name, sql }) => [name, sql]));
 const list = await all(db, nativeTables);
 for (const name of [...guards, ...defaults.keys()]) {
  const table = list.find(row => row.name === name);
  if (!table) throw new Error(`First-run starter has no such table: ${name}. Apply the seed's migrations.`);
  if (table.type !== 'table') throw new Error(`First-run starter requires an ordinary native table: ${name}.`);
 }
 const images = await Promise.all(destinations.map(async ({ name, count, columns }) => {
  const imageColumns = await firstRunColumns(db, name);
  const actual = new Set(imageColumns.map(identifier));
  if (!imageColumns.length || [...columns].some(column => !actual.has(column))) {
   throw new Error(`First-run starter columns do not match native table ${name}. Apply the seed's migrations.`);
  }
  return { name, count, imageColumns };
 }));
 const singletons = await Promise.all([...defaults].map(async ([name, declaration]) => {
  const shape = await singletonShape(db, name, declaration);
  if (!shape) throw new Error(`First-run bootstrap columns do not match native table ${name}. Apply the seed's migrations.`);
  return shape;
 }));
 // A Base singleton whose shape differs from these declarations is an ordinary table that must be empty.
 const builtIn = [...baseSingletons].filter(([name]) => !defaults.has(name) && !guards.includes(name) &&
  list.some(table => table.name === name && table.type === 'table'));
 for (const [name, declaration] of builtIn) {
  const shape = await singletonShape(db, name, declaration);
  if (shape) singletons.push(shape);
 }
 const productTables = list.map(table => table.name).filter(name => !platformTable(name));
 return { images, singletons, definitions, tables: list.map(table => table.name), occupied: [...new Set([...guards, ...productTables])] };
}

// Undeclared columns compare with their literal schema default, so a column a
// later migration adds counts as owner data once it differs from that default.
// Without a literal default no row can be shown untouched: the table must be empty.
async function singletonShape(db, name, { entries, generated }) {
 const columns = await all(db, tableColumns, name);
 const declared = new Map(entries.map(([column, value]) => [identifier(column), value]));
 const actual = new Set(columns.map(column => identifier(column.name)));
 if (!columns.length || [...declared.keys(), ...generated].some(column => !actual.has(column))) return null;
 const expected = [];
 for (const column of columns) {
  const key = identifier(column.name);
  if (generated.has(key)) continue;
  if (declared.has(key)) { expected.push({ column: column.name, value: declared.get(key) }); continue; }
  const initial = (column.dflt_value ?? 'NULL').trim();
  if (!literalDefault.test(initial)) return { name, expected: null };
  expected.push({ column: column.name, initial });
 }
 return { name, expected };
}

// SQLite bounds expression depth, so avoid a left-deep AND chain proportional
// to the number of product tables in an edition's migrated database.
function conjunction(parts, from = 0, to = parts.length) {
 if (to === from + 1) return parts[from];
 const mid = Math.floor((from + to) / 2);
 return `(${conjunction(parts, from, mid)} AND ${conjunction(parts, mid, to)})`;
}

// True while the column stores exactly the scalar it stores for the initial
// value. The comparison applies the column's affinity. A storage class that
// differs from the value's is accepted only where that affinity converts on
// store, which a stored value equal to its own text shows. A real in a text
// column never matches: SQLite stores that default by its spelling in rows
// older than the column and by its value in rows inserted later.
const holds = (stored, initial) => `(${stored} COLLATE BINARY IS ${initial}
  AND (typeof(${stored}) IS typeof(${initial})
   OR (${stored} = CAST(${stored} AS TEXT) AND NOT (typeof(${stored}) IS 'text' AND typeof(${initial}) IS 'real'))))`;

function emptyConditions(occupied, singletons) {
 const values = [];
 const clauses = occupied.map(name => {
  const table = quote(name), shape = singletons.find(singleton => singleton.name === name);
  if (!shape?.expected) return `NOT EXISTS (SELECT 1 FROM ${table})`;
  // Each initial value is selected on its own as a scalar. Beside an operator a
  // default keeps its SQL meaning: `x IS (TRUE)` tests truth, not equality.
  const scalars = shape.expected.map(({ value, initial }, position) => {
   // A literal from this table's own definition, which the batch verifies is still current.
   if (initial !== undefined) return `(${initial}) AS d${position}`;
   const index = values.length;
   values.push(value);
   return `json_extract(?3, '$[${index}]') AS d${position}`;
  });
  const expected = shape.expected.map(({ column }, position) => holds(`stored.${quote(column)}`, `initial.d${position}`));
  return `(NOT EXISTS (SELECT 1 FROM ${table} LIMIT 1 OFFSET 1)
    AND NOT EXISTS (SELECT 1 FROM ${table} AS stored, (SELECT ${scalars.join(', ')}) AS initial WHERE NOT (${conjunction(expected)})))`;
 });
 return { clauses, inputs: values.length ? [JSON.stringify(values)] : [] };
}

export async function applyStarter(db, plan) {
 const { images, singletons, definitions, tables, occupied } = await nativeSchema(db, plan);
 if (await db.prepare('SELECT 1 FROM rer_first_run LIMIT 1').first()) return;
 const { clauses, inputs } = emptyConditions(occupied, singletons);
 const fresh = [uninitialized, ...clauses];
 if (tables.includes('rer_portability_jobs')) fresh.push(`NOT EXISTS (${completedRestore})`);
 const attempt = crypto.randomUUID();
 const now = new Date().toISOString();
 const names = JSON.stringify(images.map(({ name }) => name));
 try {
  // The claim, insert-only writes, and their exact row images commit together.
  // Triggers on destination tables could change owner data outside this set.
  await db.batch([
   // A table added, or a destination or singleton redefined, since the schema read refuses the batch.
   statement(db, `${mark} WHERE ${uninitialized}
     AND (EXISTS (SELECT 1 FROM (${nativeTables}) WHERE name NOT IN (SELECT value FROM json_each(?)))
      OR EXISTS (SELECT 1 FROM json_each(?) AS shaped WHERE (${tableDefinition} shaped.key) IS NOT shaped.value))`,
    null, '', JSON.stringify(tables), JSON.stringify(definitions)),
   statement(db, `${mark} WHERE ${conjunction(fresh)}`, attempt, now, ...inputs),
   assertClaim(db, attempt, "EXISTS (SELECT 1 FROM sqlite_schema WHERE type='trigger' AND lower(tbl_name) IN (SELECT value FROM json_each(?)))", names),
   ...plan.inserts.map(({ sql, values }) => statement(db, sql, ...values, attempt)),
   db.prepare(createFirstRunRows),
   ...images.flatMap(({ name, count, imageColumns }) => [
    assertClaim(db, attempt, `(SELECT count(*) FROM ${quote(name)}) != ?`, count),
    statement(db, `INSERT INTO ${firstRunRows}(run, name, fingerprints)
      SELECT ?, ?, json_object('columns', json(?), 'images', json_group_array(image || ''))
      FROM (SELECT ${firstRunImage(imageColumns)} AS image FROM ${quote(name)})
      HAVING ${claimed}`, marker, name, JSON.stringify(imageColumns), attempt),
   ]),
   statement(db, 'UPDATE rer_first_run SET hash = ? WHERE hash = ?', marker, attempt),
   statement(db, `${mark} WHERE ${uninitialized}`, marker, now),
  ]);
 } catch {
  throw new Error('First-run starter could not install its rows. Check native constraints, insert triggers and bookkeeping.');
 }
}
