import { rerInvocation, shared } from './shared.mjs';
import { lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { relative } from 'node:path';
import { readArchive, PortabilityError } from '../modules/portability/index.mjs';
import { readLegacyArchive } from '../modules/portability/format.mjs';
import { fileRecords } from '../modules/portability/files.mjs';
import { RerError, refuse } from './errors.mjs';
import { policyModuleURL, serializablePolicy } from './portability-policy.mjs';
import { emptyNativePreflight } from './portability-empty.mjs';
import { withManagedDataImport } from './managed-data.mjs';
import { ledgerRefusal } from './ledger-refusal.mjs';
import { applyNativeOwnerMigrations, ownerMigrationSources } from './portability-owners.mjs';

export { withManagedDataImport };

const reExport = `Re-export from the original installation with ${rerInvocation()} export --output exports/recovered.rer (add --target remote for a hosted installation), then retry ${rerInvocation()} import --input exports/recovered.rer. Keep the original archive until recovery succeeds.`;

// Seeds declare their real bindings and data policy. The shared module owns the
// archive format and atomic restore; the shared runner owns its native children.
// `hosted`: the seed's Worker also serves createPortabilityHandler at /api/portability
// to its owner, so --target remote moves the same archives out of and into a deployment.
export function localPortability({ database, binding = 'DB', buckets = {}, policy, policyModule, transient = [], platformMigrations, managedData = false, hosted = false }) {
 async function run(context, direction) {
  if (hosted && context.target === 'remote') return (await import('./hosted-transfer.mjs')).hostedTransfer({ ...context, transient }, direction);
  return runLocal(context, direction);
 }
 async function runLocal({ root, path, journal, store, signal, operationToken, platform, legacyRecovery, acknowledgeUnverifiedSchemaObjects }, direction) {
  if (direction === 'export') {
   if (await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; })) throw refuse('Export requires a new archive path.');
  }
  if(legacyRecovery && (legacyRecovery.acknowledged !== true || await lstat(legacyRecovery.output).catch(error=>{if(error.code==='ENOENT')return null;throw error;})))throw refuse('Legacy recovery requires acknowledgement and a new output archive path.');
  let unverifiedSchemaRecovery=false;
  if (direction === 'import') {
   // Refuse damaged or unverifiable archives before migrations open the
   // destination database. Worker and finalization verify again before publish.
   try {
    for await (const record of fileRecords(path,legacyRecovery?readLegacyArchive:readArchive)) {
     if(record.kind==='manifest')unverifiedSchemaRecovery=!legacyRecovery && acknowledgeUnverifiedSchemaObjects===true && record.schemaObjects===undefined;
    }
    if(journal)for await(const record of fileRecords(journal)) {}
   }
   catch (error) {
    if (error.message === 'archive_json') throw new RerError('invalid_archive', `Restore refused: the archive is damaged or incomplete. ${reExport}`, 2);
    if (!(error instanceof PortabilityError)) throw error;
    const message = error.code === 'legacy_archive_unverifiable'
     ? `Restore refused (legacy_archive_unverifiable): version 1 metadata cannot be authenticated. Upgrade the original installation and re-export, or use ${rerInvocation()} import --legacy-v1 --acknowledge-unverified-metadata --input FILE --output exports/recovered-v2.rer in an empty installation. See modules/portability/README.md#backup-only-v1-recovery.`
     : `Restore refused (${error.code}): archive verification failed. ${reExport}`;
    const refused = error.status === 409;
    throw new RerError(refused ? 'restore_refused' : 'transfer_failed', message, refused ? 4 : 1);
   }
  }
  if(legacyRecovery)store.report('Legacy v1 recovery: manifest metadata is unverified. Restored data will be audited and exported to a new v2 backup.');
  let declaration;
  try {
   if (policyModule !== undefined) {
    if (policy !== undefined) throw new PortabilityError('ambiguous_policy', 409);
    declaration = { policyModule: await policyModuleURL(root, policyModule) };
   } else declaration = { policy: serializablePolicy(policy) };
  } catch (error) {
   if (!(error instanceof PortabilityError)) throw error;
   throw refuse(`Local portability policy refused (${error.code}). Executable policies require a seed-owned policyModule with a valid default policy export.`);
  }
  if(platform==='container') return (await import('./container-transfer.mjs')).containerTransfer({root,path,journal,store,signal,direction,binding,buckets,...declaration,transient,acknowledgeUnverifiedSchemaObjects});
  const input={ root, path, journal, binding, buckets, ...declaration, transient, legacyRecovery, acknowledgeUnverifiedSchemaObjects, platformMigrations };
  // Check the executable policy before migrations; the transfer worker imports
  // it again in its own process so module closures are retained during restore.
  if (policyModule !== undefined) await nativeWorker(store,'policy-preflight',input,signal);
  // Do not apply pending product migrations to a populated recovery target.
  // Check real existing bindings first; finalize repeats this under the lock.
  if(legacyRecovery)await nativeWorker(store,'legacy-preflight',input,signal);
  if(direction==='import' && !legacyRecovery) {
   try { await emptyNativePreflight(input); }
   catch(error) {
    if(error instanceof PortabilityError && error.code.startsWith('target_not_empty:'))throw new RerError('restore_refused',occupiedRefusal(input,'target_not_empty'),4);
    if(error instanceof PortabilityError)throw refuse(`Local restore refused (${error.code}).`);
    throw error;
   }
  }
  if(unverifiedSchemaRecovery)await nativeWorker(store,'schema-recovery-preflight',input,signal);
  const {nativeApply,nativeOwners}=await nativeWorker(store,'migration-preflight',input,signal);
  // Local migrations and archive workers only use persisted bindings. They
  // need neither provider credentials nor the host's online geolocation.
  // The shared runner shows its progress (a count every ten migrations) and leaves out its
  // own info lines, which only confuse a local backup; warnings and errors print.
  const { dependencyEnvironment } = await shared('dependency-environment.mjs');
  const env = { ...dependencyEnvironment(), RER_LOCAL_OPERATION: operationToken, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_CF_FETCH_ENABLED: 'false' };
  if(nativeApply)await store.run('Applying local data migrations', 'pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'apply', database, '--local', '--persist-to', '.wrangler/state', '--config', 'wrangler.jsonc'], { cwd: root, signal, env });
  if(direction==='import' && nativeOwners)await applyNativeOwnerMigrations({root,binding,sources:await ownerMigrationSources(root,binding),store,signal,env});
  const receipt=await nativeWorker(store,direction,input,signal);
  if(legacyRecovery)receipt.output=relative(root,legacyRecovery.output);
  return { target: 'local', [direction === 'export' ? 'output' : 'input']: relative(root, path), ...receipt };
 }
 const restore = context => run(context, 'import');
 const intake = context => withManagedDataImport(context, { binding, buckets, policy, policyModule, platformMigrations, transient }, restore);
 return { legacyRecovery:true, ...(hosted ? { remote:true } : {}), export: context => run(context, 'export'), import: managedData ? intake : restore, ...(managedData ? { managedDataImport: intake } : {}) };
}

async function nativeWorker(store,direction,input,signal) {
  // The notice filter loads before the worker links its static node:sqlite import.
  const worker = fileURLToPath(new URL('./portability-worker.mjs', import.meta.url)), notice = new URL('./sqlite-notice.mjs', import.meta.url).href;
  const child = store.spawn(`${direction === 'migration-preflight' ? 'Checking migration history for' : direction === 'policy-preflight' ? 'Checking archive policy' : ['legacy-preflight','schema-recovery-preflight'].includes(direction) ? 'Checking empty recovery destination' : direction === 'export' ? 'Exporting' : 'Restoring'} local installation data`, process.execPath,
   ['--import', notice, worker, direction, JSON.stringify(input)], { cwd: input.root, signal, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_CF_FETCH_ENABLED: 'false' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let receipt;
  // A failed startup can leave Wrangler's restart process running after the
  // worker reports the error. Start normal cleanup as soon as it reports failure.
  const failed = new Promise(resolve => {
   child.on('message', message => {
    if (typeof message?.progress === 'string') store.report(message.progress);
    else {
     receipt = message;
     if (receipt?.ok === false) resolve();
    }
   });
  });
  const closed = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  await Promise.race([exited, failed]);
  await store.stop(child);
  const status = await closed;
  if (!receipt || typeof receipt !== 'object') throw new RerError('transfer_failed', `Local portability ended before it finished (${status.signal ? `signal ${status.signal}` : `exit code ${status.code}`}). Run the same command again; it starts over${direction === 'import' ? ' and first cleans up anything this attempt staged' : ''}.`, 1);
  if (status.code !== 0 || !receipt.ok) throw new RerError(receipt.code ?? 'transfer_failed', receipt.reason==='legacy_restored_export_failed'
   ? `Legacy data was restored and audited, but its v2 export failed. Preserve this installation, resolve the output problem, then run ${rerInvocation()} export --output FILE. Do not reset it to retry recovery.`
   : receipt.reason === 'archive_json' ? `Restore refused: the archive is damaged or incomplete. ${reExport}`
   : receipt.reExport ? `Restore refused (schema_mismatch): the schema definitions cannot be safely verified by this version. ${reExport}`
   : receipt.identityTable ? `Transfer refused (identity_table_undeclared:${receipt.identityTable}): declare this table in includeTables to transfer its rows or excludeTables to omit them.`
   : receipt.safety ? `Restore refused (${receipt.reason}): safety normalization for ${receipt.safety} violates the declared import policy.`
   : receipt.reason === 'schema_mismatch:owner_migration_history' ? 'Restore refused (schema_mismatch:owner_migration_history): the recorded migration order or file contents differ from this checkout.'
   : receipt.reason?.startsWith('migration_ledger:') ? ledgerRefusal(receipt)
   : receipt.migration ? `Restore refused (schema_mismatch:migration_data): migration ${receipt.migration} changed data after this archive was made, so its rows would skip that change. Restore an archive made after it.`
   : ['erasure_epoch','erased_row'].includes(receipt.reason) ? `Restore refused (${receipt.reason}): after the archive was made, people were erased from this installation, or an agent's access or a lasting yes was ended. Restore a later backup, or add --journal and the latest one: the restore then leaves the erased people out, brings over the stops this tool declares and says by table what it did. Look at /agents afterwards.`
   : receipt.reason === 'later_journal' ? 'Restore refused (later_journal): the archive given with --journal is not a later backup of the same installation as --input.'
   : receipt.laterTable ? `Restore refused (${receipt.reason}): ${receipt.reason === 'later_columns' ? `somebody was erased after the --input archive was made, and the later backup's "${receipt.laterTable}" rows lack a column of this version, so the two cannot be compared` : `a "${receipt.laterTable}" record of the later backup and another one of the older backup have the same unique value`}. Nothing was changed. Restore the later backup by itself instead: ${rerInvocation()} import --input ${input.journal ? relative(input.root, input.journal) : 'LATER'}.`
   : receipt.occupied ? occupiedRefusal(input,receipt.reason)
   : receipt.storageTransport ? `The connection to the local Wrangler storage runtime failed (${receipt.storageTransport}) while ${receipt.step}. Keep the archive and retry the import once local Wrangler can start and respond.`
   : direction === 'import' && receipt.native?.class === 'TypeError' ? `Local restore stopped while ${receipt.step} (TypeError). Keep the archive. Report this stage and the rer version if the same command fails again.`
   : `The portability module refused or failed the archive operation (${receipt.reason ?? 'incomplete'}${receipt.native ? `: ${receipt.native.class}${receipt.native.code && receipt.native.code !== receipt.reason ? `, code ${receipt.native.code}` : ''}` : ''})${receipt.step ? ` during ${receipt.step}` : ''}.${receipt.native && receipt.exitCode === 1 ? ' Run the same command again; it starts over.' : ''}`, receipt.exitCode ?? 1);
  delete receipt.ok;
  return receipt;
}

function occupiedRefusal(input,reason) {
 return `Restore refused (${reason}): this installation already contains ${reason === 'bucket_not_empty' ? 'files' : 'people or data'}. Import restores into an empty installation. Use a fresh installation, or to replace this installation's data, keep a copy with ${rerInvocation()} export --output exports/before-restore.rer, then run ${rerInvocation()} reset --yes and ${rerInvocation()} import --input ${relative(input.root, input.path)} again.`;
}
