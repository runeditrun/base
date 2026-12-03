import { rerInvocation } from './rer-invocation.mjs';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFile, readdir, unlink } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privateDirectory, writePrivateFile } from './private-files.mjs';
import { selectLocalState } from './local/state.mjs';
import { labels } from './adapter-labels.mjs';
import { commandFailure, installationFailure } from './failures.mjs';

// Miniflare's named D1 identity: the declared database id determines its SQLite file.
function databaseFile(id) {
 const key = createHash('sha256').update('miniflare-D1DatabaseObject').digest();
 const name = createHmac('sha256', key).update(id).digest().subarray(0, 16);
 return Buffer.concat([name, createHmac('sha256', key).update(name).digest().subarray(0, 16)]).toString('hex') + '.sqlite';
}

async function inspectLedger(root, state, table, targetFile) {
 const directory = join(state, 'v3/d1/miniflare-D1DatabaseObject');
 const names = new Set(), targetNames = new Set();
 let targetReady = false;
 let files;
 try { files = await readdir(directory); } catch (error) { if (error.code === 'ENOENT') return { names, targetNames, targetReady }; throw error; }
 const quoted = `"${table.replaceAll('"', '""')}"`;
 for (const file of files.filter(name => name.endsWith('.sqlite'))) {
  const filePath = join(directory, file);
  let db;
  try {
   db = new DatabaseSync(filePath, { readOnly: true });
   if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) {
    const columns = new Set(db.prepare(`PRAGMA table_info(${quoted})`).all().map(column => column.name));
    const hasState = columns.has('state');
    const rows = db.prepare(hasState ? `SELECT name, state FROM ${quoted}` : `SELECT name FROM ${quoted}`).all();
    let applying = false;
    for (const row of rows) {
     if (hasState && row.state === 'applying') { applying = true; continue; }
     names.add(row.name);
     if (file === targetFile) targetNames.add(row.name);
    }
    if (file === targetFile && !applying) targetReady = true;
   }
  } catch (error) {
   const location = relative(root, filePath) || '.wrangler/state';
   const detail = String(error?.errstr || error?.message || error?.code || 'SQLite error').split('\n')[0];
   const message = `Local database at ${location} could not be read (${detail}). Existing local state in .wrangler/state was kept. Repair or re-restore the database, or back up .wrangler/state and run ${rerInvocation()} reset --yes before retrying.`;
   throw Object.assign(installationFailure('command_failed', { step: 'setup', diagnostic: commandFailure(message, {}) }), { cause: error });
  } finally { db?.close(); }
 }
 return { names, targetNames, targetReady };
}

// Vite's last build copied only the migrations that existed then. Keep its D1
// identity, but give Wrangler the complete current source inventory, including
// files just acquired by git pull. The temporary config contains no app vars.
export async function migrateOperator(context, database) {
 const { root, demo, store } = context;
 const config = JSON.parse(await readFile(join(root, 'dist/server/wrangler.json'), 'utf8'));
 const binding = config.d1_databases?.find(item => item.database_name === database || item.binding === database);
 if (!binding) throw new Error(`Local migration database ${database} is missing from the built configuration. Run ${rerInvocation()} setup.`);
 const state = resolve(root, demo?.state ?? await selectLocalState(root));
 const inventory = resolve(root, 'migrations/core');
 const names = (await readdir(inventory)).filter(name => name.endsWith('.sql')).sort();
 const table = binding.migrations_table ?? 'd1_migrations';
 const id = binding.preview_database_id ?? binding.database_id;
 const targetFile = typeof id === 'string' && id ? databaseFile(id) : undefined;
 const before = await inspectLedger(root, state, table, targetFile);
 // A restored or already-current local database needs no extra Wrangler/workerd
 // start just to report zero pending migrations right before Vite opens it.
 const pending = names.filter(name => !(before.targetReady ? before.targetNames : before.names).has(name));
 if (before.targetReady && names.length > 0 && pending.length === 0) {
  if (store.state) store.state.migrationsApplied = 0;
  return;
 }
 const directory = await privateDirectory(root, ['.rer', 'local']);
 const path = join(directory, `migrations-${randomUUID()}.json`);
 await writePrivateFile(path, JSON.stringify({ name: config.name, compatibility_date: config.compatibility_date,
  d1_databases: [{ ...binding, migrations_dir: inventory, migrations_pattern: `${inventory}/*.sql` }] }));
 try {
  // Wrangler redraws the full history after every migration. Keep warnings and
  // errors, then name the migrations actually applied from the durable ledger.
  if (pending.length) store.report(`Applying ${pending.length} local migrations.`);
  await context.run(labels.migrate, 'pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'apply', database,
   '--local', '--persist-to', state, '--config', path], { step: 'setup', env: { ...process.env, WRANGLER_LOG: 'warn' } });
  const after = await inspectLedger(root, state, table, targetFile);
  const applied = names.filter(name => !before.names.has(name) && after.names.has(name));
  if (applied.length) store.report(`Applied local migrations: ${applied.join(', ')}`);
  if (store.state) store.state.migrationsApplied = applied.length;
 } finally { await unlink(path); }
}
