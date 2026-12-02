import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// Match Wrangler's order: numerically prefixed files first, then lexical
// order for equal prefixes and files without a numeric prefix.
function compareMigrations(left, right) {
 const prefix = name => Number.parseInt(name, 10);
 const a = prefix(left), b = prefix(right);
 if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return a - b;
 if (Number.isFinite(a) !== Number.isFinite(b)) return Number.isFinite(a) ? -1 : 1;
 return left < right ? -1 : left > right ? 1 : 0;
}

async function apply(configPath, state, inventory) {
 const { d1_databases: [binding] } = JSON.parse(await readFile(configPath, 'utf8'));
 const names = (await readdir(inventory, { withFileTypes: true }))
  .filter(entry => entry.isFile() && !entry.name.startsWith('.') && entry.name.endsWith('.sql'))
  .map(entry => entry.name).sort(compareMigrations);
 const table = `"${(binding.migrations_table ?? 'd1_migrations').replaceAll('"', '""')}"`;
 const require = createRequire(join(process.cwd(), 'package.json'));
 const { getPlatformProxy, unstable_splitSqlQuery } = require('wrangler');
 // Wrangler's API takes the versioned state directory. Disable remote
 // bindings even if the built declaration marks its D1 binding as remote.
 const proxy = await getPlatformProxy({ configPath, persist: { path: join(state, 'v3') }, remoteBindings: false });
 try {
  const db = proxy.env[binding.binding];
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${table}(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);`).run();
  const history = async () => (await db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results.map(row => row.name);
  const before = new Set(await history());
  const pending = names.filter(name => !before.has(name));
  if (pending.length) console.log(`Applying ${pending.length} local migrations.`);
  for (const name of pending) {
   try {
    const sql = await readFile(join(inventory, name), 'utf8');
    // Match Wrangler's splitter and transaction boundary. SQLite commits the
    // migration together with its ledger entry, or rolls both back.
    const query = `${sql}\nINSERT INTO ${table} (name) values ('${name.replaceAll("'", "''")}');`;
    const result = await db.batch(unstable_splitSqlQuery(query).map(statement => db.prepare(statement)));
    if (result.some(statement => !statement.success)) throw new Error('D1 reported an unsuccessful statement.');
   } catch (error) {
    throw new Error(`Migration ${name} failed: ${(error.cause ?? error).message}`, { cause: error });
   }
  }
  const after = new Set(await history());
  const applied = pending.filter(name => after.has(name));
  if (applied.length !== pending.length) throw new Error('The local D1 ledger did not record every applied migration.');
  if (applied.length) console.log(`Applied local migrations: ${applied.join(', ')}`);
  return applied.length;
 } finally { await proxy.dispose(); }
}

try {
 const applied = await apply(...process.argv.slice(2));
 process.send?.({ applied });
}
catch (error) {
 console.error(error.message);
 process.exitCode = 1;
}
