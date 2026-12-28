import { legacyConsentRefusal } from './legacy-consent.mjs';
import { rerInvocation } from './shared.mjs';
import { isManagedDataZip } from './managed-data-zip.mjs';
import { stat } from 'node:fs/promises';
import { relative } from 'node:path';
import {localDependencyLinks} from './dependency-doctor.mjs';
import { contained } from './project.mjs';
import { missing, refuse, restoreHookError, restoreRecovery } from './errors.mjs';
import { locateExport, locateImport, locateSession } from './archive-path.mjs';
import { noDeployRecord, remoteEnvironment } from './remote-environment.mjs';
export async function transfer(project, options, signal, custody) {
 if (options.verb === 'export' && options.target === 'remote' && project.adapter.portability?.hostedExport !== undefined) {
  return (await import('./hosted-export-command.mjs')).runHostedExport(project, options, custody.store, signal);
 }
 const direction = options.verb, file = direction === 'export' ? options.output : options.input;
 if (!file) throw missing(`Provide --${direction === 'export' ? 'output' : 'input'} FILE.`);
 const target = options.target ?? 'local', api = project.adapter.portability;
 if(direction==='import' && options.legacyV1) {
  if (options.acknowledgeUnverifiedMetadata !== true) throw legacyConsentRefusal();
  if(!options.output)throw missing('Legacy v1 recovery requires --output FILE for the new v2 backup.');
  if(target!=='local'||options.platform==='container'||api?.legacyRecovery!==true)throw refuse('Legacy v1 recovery is supported only by the local Workers portability adapter in an empty isolated installation.');
 }else if(direction==='import' && (options.acknowledgeUnverifiedMetadata||options.output))throw refuse('--acknowledge-unverified-metadata and import --output require --legacy-v1.');
 if (!api || typeof api[direction] !== 'function' || (target === 'remote' && api.remote !== true)) throw refuse(`Complete ${target} ${direction} is unsupported: the reviewed portability API and binding policy must be adopted first.`);
 const { environment, record, state } = target === 'remote' ? await remoteEnvironment(project, options) : {};
 const pathArgument = async (flag, action) => {
  try { return await action(); } catch (error) {
   // These filesystem diagnostics include the caller's paths and checkout.
   // Use the flag alone to identify which private file needs attention.
   if (error.code === 'missing_input') throw missing(`${flag} was not found. ${flag === '--journal' ? restoreRecovery : 'Check the archive location and the checkout you are using.'}`);
   if (error.code === 'safety_refusal') {
    const advice = flag === '--journal' ? restoreRecovery : 'Use a private regular file you own (0600) in exports/ with no links or .. segments.';
    throw refuse(`${flag} is not a safe archive path or private file. ${advice}`);
   }
   throw error;
  }
 };
 const located = direction === 'export' ? await locateExport(project.root, file) : await pathArgument('--input', () => locateImport(project.root, file)), path = located.path;
 const legacyOutput = options.legacyV1 ? await locateExport(project.root, options.output) : undefined;
 const legacyRecovery=legacyOutput?{output:legacyOutput.path,acknowledged:options.acknowledgeUnverifiedMetadata}:undefined;
 const sessionFile = options.sessionFile ? await locateSession(project.root, options.sessionFile) : undefined;
 if(options.journal && legacyRecovery)throw refuse('--journal requires normal v2 import; legacy v1 metadata cannot authenticate a later-journal recovery.');
 if (options.journal && (direction !== 'import' || target !== 'local')) throw refuse('--journal applies to a local import only. A journal can omit later messages and audits. Use the latest verified backup alone for isolated review.');
 // A later archive of the same installation carries its latest erasure journal.
 const journal = options.journal ? await pathArgument('--journal', () => contained(project.root, options.journal, { privateFile: true })) : undefined;
 await project.adapter.prepareData?.(project.root, custody.store, signal);
 await custody.store.step(`${target === 'remote' ? 'Hosted' : 'Local'} ${direction}`);
 // Only now can the seed's Vite configuration load in a checkout that never built.
 await located.unserved(); await legacyOutput?.unserved();
 const managed = direction === 'import' && typeof api.managedDataImport === 'function' && await isManagedDataZip(path);
 const operation = managed ? api.managedDataImport : api[direction];
 const localRestore = direction === 'import' && target === 'local' && !managed && !legacyRecovery;
 const signin = async () => {
  if (!record) throw refuse(`${noDeployRecord(options, environment, { session: true })} Nothing was ${direction}ed.`);
  return (await import('./signin.mjs')).mintSignin(project, { ...options, environment, json: true }, undefined, { state });
 };
 // Seed preflight commands can print absolute paths before refusing the archive.
 if (localRestore) custody.store.addSecrets?.([project.root, path, journal]);
 let result;
 try {
  result = await operation.call(api, { root: project.root, target, path, journal, origin: options.origin, ...(environment ? { environment } : {}), sessionFile, signin, signal, platform:options.platform, legacyRecovery, acknowledgeUnverifiedSchemaObjects:options.acknowledgeUnverifiedSchemaObjects, ...custody });
 } catch (error) {
  if (!localRestore) throw error;
  throw await restoreHookError(error, project.root, journal);
 }
 // The archive's size, for the line a finished export ends with.
 if(direction==='export')return {...result,target,...(environment?{environment}:{}),...(target==='remote'&&options.origin?{origin:new URL(options.origin).origin}:{}),output:result.output??relative(project.root,path),bytes:(await stat(path)).size,captureLog:relative(project.root,custody.store.logPath)};
 const needsRelink = direction === 'import' && target === 'local' && (await localDependencyLinks(project.root)).some(link => link.needs_relink);
 if (localRestore && journal) {
  const recoveryWarning = 'A journal can carry a stop without the later messages, corrections or audit entries. Keep both installations stopped. Preserve the original and its audit history. Use only the latest verified backup after all erasures and restrictions, by itself, for isolated human review.';
  custody.store.report(recoveryWarning, { logOnly: true });
  return { ...result, captureLog: relative(project.root, custody.store.logPath), ...(needsRelink ? { needsRelink } : {}), recoveryWarning };
 }
 if (needsRelink) {
  custody.store.report(`Imported provider links need fresh approval. Run ${rerInvocation()} setup with RER_LINK_TOKEN_FILE to re-link this installation.`);
  return {...result,needsRelink:true,nextCommand:`${rerInvocation()} setup`};
 }
 if(direction==='import' && target==='remote') return { ...result, ...(environment?{environment}:{}), input: result.input ?? relative(project.root,path), captureLog: relative(project.root, custody.store.logPath), nextCommand: sessionFile ? `open ${result.origin ?? options.origin}` : `${rerInvocation()} signin${environment === 'production' ? '' : ` --environment ${environment}`}` };
 return direction === 'import' ? { ...result, captureLog: relative(project.root, custody.store.logPath), nextCommand: `${rerInvocation()} setup` } : result;
}
