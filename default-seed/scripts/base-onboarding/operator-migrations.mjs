import { randomUUID } from 'node:crypto';
import { readFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateDirectory, writePrivateFile } from './private-files.mjs';
import { selectLocalState } from './local/state.mjs';
import { labels } from './adapter-labels.mjs';
import { rerInvocation } from './rer-invocation.mjs';

const worker = fileURLToPath(new URL('./operator-migration-worker.mjs', import.meta.url));

// Vite's last build copied only the migrations that existed then. Keep its D1
// identity, but apply the complete current source inventory, including files
// just acquired by git pull. The temporary config contains no app vars.
export async function migrateOperator(context, database) {
 const { root, demo, store } = context;
 const config = JSON.parse(await readFile(join(root, 'dist/server/wrangler.json'), 'utf8'));
 const binding = config.d1_databases?.find(item => item.database_name === database || item.binding === database);
 if (!binding) throw new Error(`Local migration database ${database} is missing from the built configuration. Run ${rerInvocation()} setup.`);
 const state = resolve(root, demo?.state ?? await selectLocalState(root));
 const inventory = join(root, 'migrations/core');
 const directory = await privateDirectory(root, ['.rer', 'local']);
 const path = join(directory, `migrations-${randomUUID()}.json`);
 await writePrivateFile(path, JSON.stringify({ name: config.name, compatibility_date: config.compatibility_date,
  d1_databases: [binding] }));
 let count = 0;
 try {
  await context.run(labels.migrate, 'node', [worker, path, state, inventory], {
   step: 'setup',
   // D1 SQL needs no request metadata or application environment files.
   env: { ...process.env, WRANGLER_LOG: 'warn', WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_CF_FETCH_ENABLED: 'false',
    CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false', CLOUDFLARE_INCLUDE_PROCESS_ENV: 'false' },
   stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
   onChild: child => child.on('message', message => { if (Number.isSafeInteger(message?.applied)) count = message.applied; }),
  });
  if (store.state) store.state.migrationsApplied = count;
 } finally { await unlink(path); }
}
