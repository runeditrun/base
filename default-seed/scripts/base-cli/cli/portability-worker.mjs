import { failureStep } from '../modules/portability/archive-step.mjs';
import { installD1Preflight } from '../modules/container/adapters/d1-workerd-setup.mjs';
import { portabilityPlan, ensurePortabilitySchema } from '../modules/container/portability-schema.mjs';
import { exportArchive, importArchive, fileRecords } from '../modules/portability/files.mjs';
import { readLegacyArchive } from '../modules/portability/format.mjs';
import { recoverLegacyArchive } from '../modules/portability/legacy-files.mjs';
import { requireEmptyTables } from '../modules/portability/restore-empty.mjs';
import { legacyTargetState, requireLegacyEmpty, requireProductEmpty } from '../modules/portability/legacy-safety.mjs';
import { migrationReplay } from '../modules/portability/migration-history.mjs';
import { join } from 'node:path';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createPortability, PortabilityError, readArchive } from '../modules/portability/index.mjs';
import { transferProgress } from '../modules/portability/progress.mjs';
import { compactLocalDatabase } from './portability-compact.mjs';
import { localStorageTransport, nativeFailure, stateBytes } from './portability-progress.mjs';
import { parseJsonc } from './jsonc.mjs';
import { awaitMiniflareReplies } from './miniflare-replies.mjs';
import { loadPolicy } from './portability-policy.mjs';
import { appliedMigrations, platformMigrationDeclaration, nativeMigrationPreflight } from './portability-migrations.mjs';
import { nativeMigrationHistory, ownerMigrationPolicy, ownerMigrationSources } from './portability-owners.mjs';

// Transfers read only the D1 database and R2 buckets. A configuration with just
// those keeps the app's other bindings out of the proxy: a Durable Object class
// it cannot export otherwise makes workerd print a warning on every transfer.
async function dataConfiguration(root) {
 const config = parseJsonc(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
 const directory = join(root, '.wrangler'), path = join(directory, `rer-portability-${process.pid}.json`);
 await mkdir(directory, { recursive: true });
 await writeFile(path, JSON.stringify(Object.fromEntries(['name', 'compatibility_date', 'compatibility_flags', 'd1_databases', 'r2_buckets'].filter(key => config[key] !== undefined).map(key => [key, config[key]]))), { mode: 0o600 });
 return path;
}

let importStep = 'verifying the archive';
async function run(direction, { root, path, journal, binding, buckets, policy, policyModule, transient, legacyRecovery, acknowledgeUnverifiedSchemaObjects, platformMigrations }) {
 // Lines for the person go to the CLI over IPC, which prints them as the command's progress.
 const progress = transferProgress(line => process.send({ progress: line }));
 if (!legacyRecovery && ['export', 'import'].includes(direction)) progress({ phase: 'start', direction, bytes: direction === 'export' ? await stateBytes(join(root, '.wrangler/state')) : (await stat(path)).size });
 // Validate all inputs before opening bindings or acquiring a restore lock.
 if (direction === 'import') {
  progress({ phase: 'checking', direction });
  for await (const record of fileRecords(path,legacyRecovery?readLegacyArchive:readArchive)) {}
  if(journal)for await(const record of fileRecords(journal)) {}
 }
 const inputPolicy = policy;
 policy = await loadPolicy(root, inputPolicy, policyModule);
 const declaration=platformMigrationDeclaration(platformMigrations);
 if (direction === 'policy-preflight') return { checkedPolicy: true };
 importStep = 'opening local D1 and R2';
 const require = createRequire(join(root, 'package.json'));
 const { getPlatformProxy, unstable_splitSqlQuery } = require('wrangler');
 awaitMiniflareReplies();
 installD1Preflight(createRequire(require.resolve('wrangler/package.json'))('miniflare').D1_PLUGIN);

 // Unlike Wrangler's --persist-to base, the API takes the versioned directory.
 const configPath = await dataConfiguration(root);
 let proxy;
 try {
  proxy = await getPlatformProxy({ configPath, persist: { path: join(root, '.wrangler/state/v3') }, remoteBindings: false });
  const db = proxy.env[binding], owners = await ownerMigrationSources(root, binding);
  const migrationHistory = () => nativeMigrationHistory(db, owners);
  if(direction==='migration-preflight') {
   const result=await nativeMigrationPreflight({root,db,binding,platformMigrations,ownerSources:owners});
   if(!owners.length)return result;
   const history=await migrationHistory();
   return {...result, nativeOwners: !history || history.table==='d1_migrations'};
  }
  const migrations=async()=>migrationReplay(await appliedMigrations(root,db,binding,declaration,unstable_splitSqlQuery,owners),policy,declaration);
  const boundBuckets = Object.fromEntries(Object.entries(buckets).map(([name, binding]) => [name, proxy.env[binding]]));
  policy = ownerMigrationPolicy(await loadPolicy(root, inputPolicy, policyModule, { db, buckets: boundBuckets }), owners);
  const options={ db, buckets: boundBuckets, policy, migrations, migrationHistory };
  if(direction==='schema-recovery-preflight') { await requireProductEmpty(options);return {checkedEmpty:true}; }
  if(direction==='legacy-preflight') {
   await requireLegacyEmpty(options,await legacyTargetState(options.db,options.migrations));
   return {checkedEmpty:true};
  }
  importStep = 'checking local restore storage';
  await ensurePortabilitySchema(proxy.env[binding], await portabilityPlan(unstable_splitSqlQuery));
  if(legacyRecovery)return await recoverLegacyArchive(options,path,legacyRecovery.output,transient,legacyRecovery.acknowledged);
  if (direction === 'import') await requireEmptyTables(options);
  const service = await createPortability(options);
  // This checkout's operation lock means no other import can be running. Abort
  // the recorded abandoned job, dropping only its exact staging copies and
  // sidecars before the replacement import creates its own scratch tables.
  if (direction === 'import' && await service.imports.abortAbandoned()) process.send({ progress: 'Cleaned up an unfinished earlier import: a restore that stopped part-way left its staged data here. Its staging is removed and this import starts from the beginning.' });
  importStep = 'preparing the restore';
  return await (direction === 'export' ? exportArchive(service,path,transient,progress) : importArchive(service,path,transient,journal,progress,{acknowledgeUnverifiedSchemaObjects}));
 } finally {
  await proxy?.dispose(); await rm(configPath, { force: true });
  if (direction === 'import' && proxy) await compactLocalDatabase(root).catch(error => process.send({ progress: `The local database file could not be rewritten after this import (${/^[A-Z_]+$/.test(error.code ?? '') ? error.code : error.name}), so parts of the imported archive can still be read in it. Free some disk space, then run the import again; for a completed import, export, reset and import once more.` }));
 }
}

// The receipt goes to the CLI over IPC: nothing it holds reaches the terminal.
const reply = message => new Promise(resolve => process.send(message, () => { process.disconnect(); resolve(); }));
try { await reply({ ok: true, ...await run(process.argv[2], JSON.parse(process.argv[3])) }); }
catch (error) {
 // Erasure-fence refusals name the fence: an older archive is refused, not a failed transfer.
 const refusal = error instanceof PortabilityError && (error.status === 409 || ['wrong_product', 'schema_mismatch', 'migration_ledger', 'table_inventory', 'configuration_inventory', 'erased_row', 'erasure_epoch', 'later_journal', 'invalid_journal', 'staged_validation'].includes(error.code.split(':')[0]));
 const exitCode = error.message === 'archive_json' ? 2 : refusal || error.code === 'EEXIST' ? 4 : 1;
 // Report symbolic codes and identities verified against the checkout or the
 // known Platform ledger name; native database errors can contain private data.
 const ledgerIdentity = error instanceof PortabilityError && error.code.startsWith('migration_ledger:') ? error.migration ?? error.identity : undefined;
 const migrationHistory = error instanceof PortabilityError && (error.code === 'schema_mismatch:owner_migration_history' || error.code.startsWith('schema_mismatch:migration_history:'));
 const reason = error instanceof PortabilityError ? (error.code.startsWith('migration_ledger:') ? error.code + (ledgerIdentity ? ':' + ledgerIdentity : '') : migrationHistory ? error.code : error.code.split(':')[0]) : /^[A-Z_]+$/.test(error.code ?? '') ? error.code : error.message === 'archive_json' ? 'archive_json' : 'native_error';
 // A later migration that changes restorable data is named: it is a file of this installation.
 const migration = error instanceof PortabilityError && error.code.startsWith('schema_mismatch:migration_data:') ? error.code.slice('schema_mismatch:migration_data:'.length) : undefined;
 // An unapplied migration is a file of this checkout: it is named so it can be applied.
 const unapplied = error instanceof PortabilityError && error.code === 'migration_ledger:unapplied' ? error.migration : undefined;
 const reExport = error instanceof PortabilityError && ['schema_mismatch:legacy_schema','schema_mismatch:unsupported_sql'].includes(error.code);
 // A populated destination names its table or bucket: schema names, never row data.
 const occupied = error instanceof PortabilityError && /^(target|bucket)_not_empty:/.test(error.code) ? error.code.slice(error.code.indexOf(':') + 1) : undefined;
 // Two archives that cannot be combined name the table where they clash.
 const laterTable = error instanceof PortabilityError && /^later_(columns|file|row_conflict):/.test(error.code) ? error.code.slice(error.code.indexOf(':') + 1) : undefined;
 // Safety diagnostics contain only policy schema names, never source values.
 const identityTable = error instanceof PortabilityError && error.code.startsWith('identity_table_undeclared:') ? error.code.slice('identity_table_undeclared:'.length) : undefined;
 const safety = error instanceof PortabilityError && error.code.startsWith('import_row_') ? error.code.slice(error.code.indexOf(':')+1) : undefined;
 // Anything that is not a portability refusal names its class and code, never its message: that can hold row data.
 const native = error instanceof PortabilityError || error.message === 'archive_json' ? undefined : nativeFailure(error);
 const importing = process.argv[2] === 'import';
 const step = importing ? (native?.class === 'TypeError' ? failureStep(error) ?? importStep : undefined) : failureStep(error) ?? process.argv[2];
 const storageTransport = importing && importStep !== 'verifying the archive' ? localStorageTransport(error) : undefined;
 process.exitCode = exitCode;
 await reply({ ok: false, code: exitCode === 2 ? 'invalid_archive' : exitCode === 4 ? 'restore_refused' : 'transfer_failed', reason, step, ...(reExport ? { reExport: true } : {}), ...(migration ? { migration } : {}), ...(unapplied ? { unapplied } : {}), ...(occupied ? { occupied } : {}), ...(laterTable ? { laterTable } : {}), ...(identityTable ? { identityTable } : {}), ...(safety ? { safety } : {}), ...(storageTransport ? { storageTransport } : {}), ...(native ? { native } : {}), exitCode });
}
