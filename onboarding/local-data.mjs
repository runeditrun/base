import { rerInvocation } from './rer-invocation.mjs';
import { createHash, createHmac } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { commandFailure } from './failures.mjs';
import { privateDirectory, writePrivateFile } from './private-files.mjs';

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
 let found = false;
 for (const file of files) {
  let db;
  try {
   db = new DatabaseSync(join(directory, file), { readOnly: true });
   const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'").all().map(row => row.name));
   if (!tables.size) continue;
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
 if (!found && await hadDatabase(root)) lost.push('The local database of this tool is gone: .wrangler/state holds none, although this checkout has had one.');
 return { lost, pending, notes, found };
}

export const wayBack = () => `To bring the data back from a backup, keep what is left and load the backup beside it: mv .wrangler/state .wrangler/state-kept (when it exists), ${rerInvocation()} import --input BACKUP, then ${rerInvocation()} setup. That keeps .dev.vars and its keys. To start again with an empty tool instead: ${rerInvocation()} reset --yes, then ${rerInvocation()} setup.`;

// Setup and dev would only build an empty table or tool over the loss.
export async function refuseLostData(root, database) {
 const { lost } = await inspectLocalData(root, database);
 if (lost.length) throw commandFailure(`${lost.join('\n')}\nNothing was changed or created.\n${wayBack()}`, {});
}
