import { rerInvocation } from './rer-invocation.mjs';
import { createHash, createHmac } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { readSettings } from './adapter-settings.mjs';
import { commandFailure } from './failures.mjs';
import { privateDirectory, writePrivateFile } from './private-files.mjs';

const portable = basename(dirname(fileURLToPath(import.meta.url))) === 'base-onboarding';

const receiptFile = 'database.json';
const databases = 'v3/d1/miniflare-D1DatabaseObject';
const quote = name => `"${name.replaceAll('"', '""')}"`;
const exists = path => lstat(path).then(() => true, error => { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false; throw error; });

// Miniflare's named D1 identity: the declared database id determines its SQLite file.
export function databaseFile(id) {
 const key = createHash('sha256').update('miniflare-D1DatabaseObject').digest();
 const name = createHmac('sha256', key).update(id).digest().subarray(0, 16);
 return Buffer.concat([name, createHmac('sha256', key).update(name).digest().subarray(0, 16)]).toString('hex') + '.sqlite';
}

// Every setup and dev start that leaves a migrated database says so here. The
// file goes with `rer reset`, so a checkout without it has never had data.
export async function rememberDatabase(root) {
 await writePrivateFile(join(await privateDirectory(root, ['.rer', 'local']), receiptFile), '{"version":1}\n');
}
async function hadDatabase(root) {
 // The other two are the dev start receipts of versions without this file.
 for (const name of [receiptFile, 'dev-started', 'open-url']) if (await exists(join(root, '.rer/local', name))) return true;
 return false;
}

// The tables the recorded migrations leave behind, from replaying them. A file
// that is gone or needs existing rows leaves the answer open.
async function expectedTables(root, names) {
 const scratch = new DatabaseSync(':memory:');
 try {
  for (const name of names) scratch.exec(await readFile(join(root, 'migrations/core', name), 'utf8'));
  return scratch.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'").all().map(row => row.name);
 } catch { return undefined; }
 finally { scratch.close(); }
}

async function targets(root, directory, database) {
 let binding;
 try {
  const config = JSON.parse(await readFile(join(root, 'dist/server/wrangler.json'), 'utf8'));
  binding = config.d1_databases?.find(item => item.database_name === database || item.binding === database);
 } catch {}
 const table = binding?.migrations_table ?? 'd1_migrations', id = binding?.preview_database_id ?? binding?.database_id;
 if (typeof id === 'string' && id) return { table, files: await exists(join(directory, databaseFile(id))) ? [databaseFile(id)] : [] };
 const files = await readdir(directory).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
 return { table, files: files.filter(name => /^[0-9a-f]{64}\.sqlite$/.test(name)) };
}

// Read-only. `lost` stops setup and dev; `pending` is ordinary work for them.
export async function inspectLocalData(root, database) {
 const directory = join(root, '.wrangler/state', databases), { table, files } = await targets(root, directory, database);
 const lost = [], pending = [], notes = [];
 let found = false, empty = false;
 for (const file of files) {
  let db;
  try {
   db = new DatabaseSync(join(directory, file), { readOnly: true });
   const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'").all().map(row => row.name));
   // A record of no migrations, on its own, is as empty as no table at all.
   if (!tables.size || tables.size === 1 && tables.has(table) && !db.prepare(`SELECT 1 FROM ${quote(table)}`).get()) { empty = true; continue; }
   if (!tables.has(table)) {
    if (files.length === 1) { found = true; lost.push(`The local database holds ${tables.size} tables but no record of its migrations (${table}).`); }
    continue;
   }
   found = true;
   const tracked = db.prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name='state'`).get(table);
   const rows = db.prepare(`SELECT name${tracked ? ',state' : ''} FROM ${quote(table)} ORDER BY rowid`).all();
   const unfinished = rows.filter(row => row.state === 'applying').map(row => row.name);
   if (unfinished.length) lost.push(`Migration ${unfinished.join(', ')} started on the local database and never finished, so its tables may be half changed.`);
   const applied = rows.map(row => row.name), inventory = (await readdir(join(root, 'migrations/core'))).filter(name => name.endsWith('.sql')).sort();
   pending.push(...inventory.filter(name => !applied.includes(name)));
   const unknown = applied.filter(name => !inventory.includes(name));
   if (unknown.length) notes.push(`The local database was migrated with ${unknown.join(', ')}, which this checkout does not have. Use the version of the tool that made it.`);
   const expected = unfinished.length || unknown.length ? undefined : await expectedTables(root, applied);
   const missing = expected?.filter(name => !tables.has(name)) ?? [];
   if (missing.length) lost.push(`The local database has lost ${missing.length === 1 ? 'the table' : `${missing.length} tables:`} ${missing.join(', ')}. The rows in ${missing.length === 1 ? 'it' : 'them'} are gone from this store.`);
   if (!expected && !unfinished.length && !unknown.length) notes.push('Whether a table is missing could not be checked, because the migrations cannot be replayed on their own.');
  } catch (error) {
   found = true;
   lost.push(`The local database ${file} in .wrangler/state could not be read (${String(error?.errstr || error?.code || 'SQLite error').split('\n')[0]}).`);
  } finally { db?.close(); }
 }
 if (!found && await hadDatabase(root)) lost.push(empty
  ? 'The local database of this tool has lost all its tables: the one in .wrangler/state is empty, although this checkout has had one with data.'
  : 'The local database of this tool is gone: .wrangler/state holds none, although this checkout has had one.');
 return { lost, pending, notes, found };
}

// Whether the store has an active owner: undefined when it has, 'unclaimed'
// before setup claims the first one, 'gone' when the claimed one is missing.
// Setup claims only once, so it never replaces an owner who is gone.
export async function missingOwner(root, database) {
 const directory = join(root, '.wrangler/state', databases), { files } = await targets(root, directory, database);
 let missing;
 for (const file of files) {
  let db;
  try {
   db = new DatabaseSync(join(directory, file), { readOnly: true });
   const claimed = db.prepare('SELECT 1 FROM oa_bootstrap').get();
   if (db.prepare("SELECT 1 FROM oa_operators WHERE role='owner' AND status='active'").get()) return undefined;
   missing = claimed ? 'gone' : missing ?? 'unclaimed';
  } catch (error) { if (error?.code !== 'ERR_SQLITE_ERROR') throw error; }
  finally { db?.close(); }
 }
 return missing;
}

// Data in this store sealed with another installation key than the given ones,
// by place. Only key ids are read. A new key could never open it.
export async function sealedWithout(root, database, { INSTALLATION_KEY: key, INSTALLATION_KEY_PREVIOUS: previous } = {}) {
 const directory = join(root, '.wrangler/state', databases), { files } = await targets(root, directory, database);
 const { installationKeyId } = await import(new URL(portable ? '../base-cli/modules/dependencies/sealing.mjs' : '../modules/dependencies/sealing.mjs', import.meta.url));
 const held = (await Promise.all([key, previous].map(value => installationKeyId(value).catch(() => undefined)))).filter(Boolean);
 const declared = await readFile(join(root, 'deploy.json'), 'utf8').then(JSON.parse).catch(() => ({}));
 const places = [];
 for (const file of files) {
  let db;
  try {
   db = new DatabaseSync(join(directory, file), { readOnly: true });
   const column = (table, name) => db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').get(table, name);
   if (column('rer_dependency_keys', 'private_key')) for (const row of db.prepare(`SELECT interface,json_extract(private_key,'$.kid') AS kid FROM rer_dependency_keys WHERE json_valid(private_key) AND json_type(private_key,'$.ciphertext')='text'`).all())
    if (!held.includes(row.kid)) places.push(`the connection ${row.interface}`);
   const registered = column('rer_installation_sealed_columns', 'cipher_column') ? db.prepare('SELECT table_name AS "table",cipher_column AS "column" FROM rer_installation_sealed_columns').all() : [];
   const seals = new Map([...registered, ...declared.installationSeals ?? []].map(item => [`${item.table}.${item.column}`, item]));
   for (const [name, seal] of seals) if (column(seal.table, seal.column)) {
    const value = quote(seal.column), rows = db.prepare(`SELECT substr(${value},-43) AS kid,count(*) AS n FROM ${quote(seal.table)} WHERE typeof(${value})='text' AND substr(${value},-44,1)='.' GROUP BY 1`).all();
    const n = rows.filter(row => !held.includes(row.kid)).reduce((sum, row) => sum + Number(row.n), 0);
    if (n) places.push(`${n} ${n === 1 ? 'value' : 'values'} in ${name}`);
   }
  } catch (error) { if (error?.code !== 'ERR_SQLITE_ERROR') throw error; }
  finally { db?.close(); }
 }
 return places;
}

export const keyWayBack = () => `Put the INSTALLATION_KEY line this tool had back into .dev.vars from a copy of that file, then run ${rerInvocation()} setup. If there is no copy, that data can never be read again. To go on without it: ${rerInvocation()} export --output exports/without-key.rer, mv .wrangler/state .wrangler/state-kept, give INSTALLATION_KEY a new value in .dev.vars (openssl rand -hex 32 prints one), ${rerInvocation()} import --input exports/without-key.rer, then ${rerInvocation()} setup. Everything else is kept; connect those tools and enter those values again.`;

// Setup writes a new secret for each one .dev.vars lacks. It says which, and
// stops where data sealed with the old installation key would be left unreadable.
export async function refuseLostKey({ root, store, manifest }, database, settings) {
 const { found } = await inspectLocalData(root, database);
 if (!found) return;
 const { values } = await readSettings(root, settings), generated = (manifest?.fields ?? []).filter(field => field.kind === 'secret' && field.input === 'managed' && field.generate && !Object.hasOwn(values, field.name)).map(field => field.name);
 if (generated.includes('INSTALLATION_KEY')) {
  const places = await sealedWithout(root, database, values);
  if (places.length) throw commandFailure(`INSTALLATION_KEY is missing from .dev.vars, and this tool holds data sealed with the one it had: ${places.join(', ')}. A new key could not open it.\nNothing was changed or created.\n${keyWayBack()}`, {});
 }
 if (generated.length) store.report(`.dev.vars lacks ${generated.join(', ')} though this tool has data. Setup writes ${generated.length === 1 ? 'a new one' : 'new ones'}.${generated.includes('INSTALLATION_KEY') ? ' No data here is sealed with the old installation key.' : ''}${generated.includes('SESSION_SECRET') ? ' Everyone signs in again.' : ''}`);
}

export const wayBack =() => `To bring the data back from a backup, keep what is left and load the backup beside it: mv .wrangler/state .wrangler/state-kept (when it exists), ${rerInvocation()} import --input BACKUP, then ${rerInvocation()} setup. That keeps .dev.vars and its keys. To start again with an empty tool instead: ${rerInvocation()} reset --yes, then ${rerInvocation()} setup.`;

// Setup and dev would only build an empty table or tool over the loss.
export async function refuseLostData(root, database) {
 const { lost } = await inspectLocalData(root, database);
 if (lost.length) throw commandFailure(`${lost.join('\n')}\nNothing was changed or created.\n${wayBack()}`, {});
}
