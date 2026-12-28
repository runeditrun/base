import { execFile } from 'node:child_process';
import { chmod, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { locateExport } from './archive-path.mjs';
import { checkoutWrangler, loginCommand } from './cloudflare-login.mjs';
import { refuse } from './errors.mjs';
import { hostedDatabaseExport } from './hosted-export.mjs';
import { rerInvocation, shared } from './shared.mjs';
import { loginOf } from '../modules/deploy-kit/cloudflare-login.mjs';
import { ledgerTables } from '../modules/deploy-kit/migration-ledger.mjs';
import { query } from '../modules/deploy-kit/migrations.mjs';
import { ownerResourceName } from '../modules/deploy-kit/owner.mjs';
import { apiBase } from '../modules/deploy-kit/r2-object-transport.mjs';

const size = bytes => {
 const units = ['bytes', 'KB', 'MB', 'GB'];
 let value = bytes, unit = 0;
 while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++; }
 return `${unit ? value.toFixed(1) : value} ${unit || value !== 1 ? units[unit] : 'byte'}`;
};
export const fileCount = ({ files, more }) => `${more ? 'more than ' : ''}${files} file${files === 1 ? '' : 's'}`;

/** What `rer deploy --remove` would delete, one line each (installation-remove.mjs removalPlan). */
export function removalPlanLines(plan) {
 const state = item => item.gone ? '; already gone' : item.unowned ? `; not proven to be the one rer created (${item.unowned}), so --remove stops here and deletes nothing`
  : item.unconfirmed ? '; its creation was never confirmed, so --remove deletes it only if it is empty' : '';
 const lines = [
  ...plan.workers.map(item => `Worker: ${item.name}${item.durableObjects?.length ? `, with the data of its Durable Objects (${item.durableObjects.join(', ')})` : ''}${state(item)}`),
  ...(plan.origin ? [`Address: ${plan.origin}`] : []),
  ...plan.d1.map(item => `Database: ${item.name}${item.bytes === undefined ? '' : `, ${size(item.bytes)}`}${state(item)}`),
  ...plan.r2.map(item => `Bucket: ${item.name}${item.files === undefined ? '' : `, ${fileCount(item)}`}${state(item)}`),
  ...plan.kv.map(item => `KV namespace: ${item.name}${state(item)}`),
  ...plan.queues.map(item => `Queue: ${item.name}, with any messages in it${state(item)}`),
 ];
 return [
  `--remove would delete this from the ${plan.environment} environment. This is a dry run: nothing was deleted.`,
  ...(lines.length ? lines : ['Nothing: the deployment record names no Worker, database, bucket or queue.']).map(line => `  ${line}`),
  plan.providerChecked ? 'Read from the deployment record and from Cloudflare.'
   : `Read from the deployment record only: Cloudflare was not asked, because this computer has no Cloudflare login and CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are not both set. Run ${loginCommand()} to see sizes, file counts and what still exists.`,
  ...(plan.d1.length || plan.r2.length ? ['--remove first saves a checked copy of each database in exports/. It copies no files: while a bucket holds any, it stops and deletes nothing unless you add --yes.'] : []),
 ];
}

const TABLES = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite~_%' ESCAPE '~' AND name NOT LIKE '~_cf~_%' ESCAPE '~' ORDER BY name";
// D1 answers at most 100 columns.
const COUNTS = 50;

/** How many rows each application table holds: `read` runs one statement on the live database or on its copy. */
async function tableRows(read) {
 const names = (await read(TABLES)).map(row => row.name), rows = new Map();
 for (let at = 0; at < names.length; at += COUNTS) {
  const part = names.slice(at, at + COUNTS);
  const [counts] = await read(`SELECT ${part.map((name, index) => `(SELECT count(*) FROM "${name.replaceAll('"', '""')}") AS c${index}`).join(', ')}`);
  part.forEach((name, index) => rows.set(name, Number(counts[`c${index}`])));
 }
 return rows;
}

/** Load the exported SQL into an empty database in memory: a cut-off or damaged file does not load, or lacks rows. */
async function copiedRows(path) {
 const { DatabaseSync } = await import('node:sqlite');
 const copy = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false, enableDoubleQuotedStringLiterals: true });
 try {
  copy.exec(await readFile(path, 'utf8'));
  if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('the copy fails SQLite\'s integrity check');
  return await tableRows(sql => copy.prepare(sql).all());
 } finally { copy.close(); }
}

// A seed's own ignore rules may not name exports/. Outside a Git checkout there is nothing to keep it out of.
async function ignoredExports(root, path) {
 const code = await new Promise(resolve => execFile('git', ['check-ignore', '-q', '--', path], { cwd: root }, error => resolve(error?.code ?? 0)));
 if (code !== 1) return;
 const { writePrivateFile } = await shared('private-files.mjs');
 const ignore = join(root, 'exports/.gitignore');
 const current = await readFile(ignore, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
 await writePrivateFile(ignore, `${current}${current && !current.endsWith('\n') ? '\n' : ''}*\n`);
}

/** The export `rer export --target remote` names, run here, then compared with the live database. */
async function saveDatabase({ root, item, api, env, store, signal, binding }) {
 const live = () => tableRows(async sql => (await query(api, item.id, sql))[0].results);
 const before = await live();
 if (![...before].some(([name, rows]) => rows && !ledgerTables.includes(name))) return { database: item.name, empty: true };
 const name = `${item.name}-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`, file = `exports/${name}.sql`;
 const unfinished = `exports/${item.name}.partial.sql`, command = hostedDatabaseExport(item.name, unfinished);
 const { path } = await locateExport(root, file), { path: partial } = await locateExport(root, unfinished);
 const { privateDirectory, writePrivateFile } = await shared('private-files.mjs');
 await privateDirectory(root, ['exports']);
 await ignoredExports(root, file);
 // Wrangler writes into this file and keeps its owner-only mode.
 await writePrivateFile(partial, '');
 try {
  const wrangler = await checkoutWrangler(root);
  if (!wrangler) throw Error(`Wrangler is not installed in this checkout; ${rerInvocation()} install adds it`);
  // Wrangler prints the download's signed address, which opens the data for an hour: show its output only on a failure, without addresses.
  let output = '';
  const view = () => ({ compactLog: true, write(text) { output = (output + text).slice(-16384); return ''; },
   end: ({ code }) => code === 0 ? '' : output = output.replace(/\bhttps?:\/\/\S+/g, '[URL omitted]') });
  try {
   await store.run(`Saving a copy of the database ${item.name}`, process.execPath, [wrangler, ...command.slice(2)], { cwd: root, signal, heavy: false, view, display: command.join(' '),
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN: loginOf(env.CLOUDFLARE_API_TOKEN)?.token ?? env.CLOUDFLARE_API_TOKEN, CLOUDFLARE_API_BASE_URL: apiBase(env).href, WRANGLER_WRITE_LOGS: 'false', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' } });
  } catch (error) {
   if (signal?.aborted) throw error;
   throw Error(/\[ERROR\]([\s\S]+?)(?:If you think this is a bug|$)/.exec(output)?.[1].replace(/\s+/g, ' ').trim().slice(0, 400) || `the export command failed (exit ${error.childExitCode ?? 'none'})`);
  }
  const rows = await copiedRows(partial).catch(error => { throw Error(`the exported file cannot be read back (${error.message.slice(0, 200)})`); });
  const after = await live();
  // A row the app wrote meanwhile may or may not be in the copy; anything else must match.
  for (const [table, count] of before) {
   const range = [count, after.get(table) ?? 0], copied = rows.get(table);
   if (copied === undefined) throw Error(`the copy is not whole: table ${table} is missing from it`);
   if (copied < Math.min(...range) || copied > Math.max(...range)) throw Error(`the copy is not whole: table ${table} has ${copied} rows in it and ${range[1]} in the live database`);
  }
  await chmod(partial, 0o600);
  await rename(partial, path);
  const total = [...rows.values()].reduce((sum, count) => sum + count, 0);
  store.report(`Saved ${file}: ${rows.size} tables and ${total} rows of ${item.name}, read back and compared with the live database. Only your user account can read it and Git ignores it.`);
  store.report(`  Load it into a fresh local store: ${binding ? `npx wrangler d1 execute ${binding} --local --persist-to exports/${name} --file ${file}` : `sqlite3 exports/${name}.db ".read ${file}"`}`);
  return { database: item.name, file, tables: rows.size, rows: total };
 } finally { await rm(partial, { force: true }); }
}

/** Before `rer deploy --remove` deletes anything: a checked copy of each database. It refuses when something would be lost
 * that no copy holds, unless `yes`. Resources removal itself refuses, or takes only when empty, are left to it. */
export async function saveBeforeRemoval({ root, plan, api, env, declaration, adapter, store, signal, again, yes }) {
 const taken = kind => plan[kind].filter(item => !item.gone && !item.unowned && !item.unconfirmed);
 const copies = [], lost = [], save = [];
 for (const item of taken('d1')) {
  const binding = (declaration.d1 ?? []).find(({ binding }) => ownerResourceName(plan.worker, binding) === item.name)?.binding;
  try {
   const copy = await saveDatabase({ root, item, api, env, store, signal, binding });
   if (copy.empty) store.report(`The database ${item.name} holds no rows: no copy is needed.`); else copies.push(copy);
  } catch (error) {
   if (signal?.aborted) throw error;
   lost.push(`Database ${item.name}: it could not be copied: ${error.message.replace(/[.\s]+$/, '')}.`);
   save.push(hostedDatabaseExport(item.name).join(' '));
  }
 }
 for (const item of taken('r2').filter(item => item.files)) {
  lost.push(`Bucket ${item.name}: ${fileCount(item)}. The copy of a database holds no files.`);
  save.push(`npx wrangler r2 object get ${item.name}/KEY --remote --file exports/FILE (one file; the Cloudflare dashboard lists the keys, and an S3 client such as rclone copies a whole bucket)`);
 }
 // The app's own hosted export reads the production installation. It needs no export by Cloudflare, which refuses some databases.
 if (lost.length && plan.environment === 'production' && adapter.portability?.hostedExport) save.unshift(`${rerInvocation()} export --target remote (this app's own export of its hosted data)`);
 else if (lost.length && plan.environment === 'production' && adapter.portability?.remote === true) save.unshift(`${rerInvocation()} export --target remote --output exports/hosted.rer (the app's own archive of its records and files, without its sign-ins)`);
 if (lost.length && !yes) throw refuse(['Nothing was deleted. --remove would lose what no copy holds:', ...lost.map(line => `  - ${line}`),
  'To save it, with the Cloudflare credentials of this deployment in the environment:', ...save.map(line => `  ${line}`),
  ...(copies.length ? [`Saved already: ${copies.map(copy => copy.file).join(', ')}`] : []),
  `Once that is saved, or if it may go, delete everything with: ${again} --remove --yes`].join('\n'));
 for (const line of lost) store.report(`Going on without a copy, because of --yes. ${line}`);
 const others = [...taken('kv').map(item => `the values in KV namespace ${item.name}`), ...plan.workers.filter(item => item.durableObjects?.length).map(item => `the data of the Durable Objects ${item.durableObjects.join(', ')}`)];
 if (others.length) store.report(`Not in any copy: ${others.join('; ')}.`);
 return copies;
}
