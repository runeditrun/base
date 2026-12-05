import { identifier, platformTable } from '../portability/bookkeeping.mjs';
import { completedRestore, createFirstRunRows, firstRunColumns, firstRunImage, firstRunRows } from '../portability/first-run-rows.mjs';
import { all, quote, statement } from '../portability/storage.mjs';
import { baseSingletons, bootstrapGuard, bootstrapRow, rowEntries } from './bootstrap.mjs';

const marker = 'starter-v1';
const uninitialized = 'NOT EXISTS (SELECT 1 FROM rer_first_run)';
const mark = 'INSERT INTO rer_first_run(hash, applied_at) SELECT ?, ?';
const claimed = 'EXISTS (SELECT 1 FROM rer_first_run WHERE hash = ?)';
const nativeTables = "SELECT lower(name) AS name, type FROM pragma_table_list WHERE schema='main' AND type IN ('table','virtual')";
const tableDefinition = "SELECT sql FROM sqlite_schema WHERE type='table' AND lower(name) = ";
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
  if (tables.has(name)) {
   throw new Error('First-run bootstrap tables must be outside starter destinations and empty guards.');
  }
  if (!defaults.has(name)) defaults.set(name, []);
  defaults.get(name).push(bootstrapRow(values, generated));
 }
 return { inserts, guards: [...tables], destinations: [...destinations.values()], defaults };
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
 const bootstrap = new Map(await Promise.all([...defaults].map(async ([name, rows]) => {
  const guard = await bootstrapGuard(db, name, rows);
  if (!guard) throw new Error(`First-run bootstrap columns do not match native table ${name}. Apply the seed's migrations.`);
  return [name, guard];
 })));
 // A Base singleton with a different native shape must be empty.
 for (const [name, rows] of baseSingletons) {
  if (defaults.has(name) || guards.includes(name) || !list.some(table => table.name === name && table.type === 'table')) continue;
  const guard = await bootstrapGuard(db, name, rows);
  if (guard) bootstrap.set(name, guard);
 }
 const tables = list.map(table => table.name);
 const empty = tables.filter(name => !platformTable(name) && !bootstrap.has(name));
 return { images, bootstrap, definitions, tables, empty };
}

export async function applyStarter(db, plan) {
 const { images, bootstrap, definitions, tables, empty } = await nativeSchema(db, plan);
 if (await db.prepare('SELECT 1 FROM rer_first_run LIMIT 1').first()) return;
 const attempt = crypto.randomUUID();
 const now = new Date().toISOString();
 // A failed guard records the first decision, making every later guard and
 // the claim a no-op. All checks and writes still share the one D1 batch.
 const skipIf = (sql, ...params) => statement(db, `${mark} WHERE ${uninitialized} AND (${sql})`, marker, now, ...params);
 const guards = [];
 if (tables.includes('rer_portability_jobs')) guards.push(skipIf(`EXISTS (${completedRestore})`));
 // Bound FROM items and expression depth independently of the edition's width.
 for (let start = 0; start < empty.length; start += 32) {
  const group = empty.slice(start, start + 32);
  guards.push(skipIf(group.map(name => `EXISTS (SELECT 1 FROM ${quote(name)})`).join(' OR ')));
 }
 for (const { sql, params } of bootstrap.values()) guards.push(skipIf(sql, ...params));
 const names = JSON.stringify(images.map(({ name }) => name));
 try {
  // The claim, insert-only writes, and their exact row images commit together.
  // Triggers on destination tables could change owner data outside this set.
  await db.batch([
   // A table added, or a destination or bootstrap table redefined, since the schema read refuses the batch.
   statement(db, `${mark} WHERE ${uninitialized}
     AND (EXISTS (SELECT 1 FROM (${nativeTables}) WHERE name NOT IN (SELECT value FROM json_each(?)))
      OR EXISTS (SELECT 1 FROM json_each(?) AS shaped WHERE (${tableDefinition} shaped.key) IS NOT shaped.value))`,
    null, '', JSON.stringify(tables), JSON.stringify(definitions)),
   ...guards,
   statement(db, `${mark} WHERE ${uninitialized}`, attempt, now),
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
  ]);
 } catch {
  throw new Error('First-run starter could not install its rows. Check native constraints, insert triggers and bookkeeping.');
 }
}
