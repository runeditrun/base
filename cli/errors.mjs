import { transferDiagnostic } from '../modules/portability/http-client.mjs';
import { nativeFailure } from './portability-progress.mjs';
import { createRequire } from 'node:module';
import { basename, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getSystemErrorMessage } from 'node:util';

export class RerError extends Error {
 constructor(code, message, exitCode, details = {}) { super(message); Object.assign(this, { code, exitCode, ...details }); }
}
export const invalid = message => new RerError('invalid_invocation', message, 2);
export const missing = message => new RerError('missing_input', message, 3);
export const refuse = message => new RerError('safety_refusal', message, 4);
export const refuseLocalOperation = error => new RerError('safety_refusal', error.message, 4, { localOperation: error.localOperation });

function pinnedExport(root, name) {
 try { return pathToFileURL(createRequire(join(root, 'package.json')).resolve(`@runeditrun/rer/${name}`)).href; }
 catch { return undefined; }
}

// A newer launcher can run a checkout's pinned adapter in this process. That pin
// approves its failures in its own copy of failures.mjs, a module instance this
// launcher's copy cannot read, so the pin's own copy is asked as well.
export async function approvedFailureFor(error, root) {
 const { shared, onboardingURL } = await import('./shared.mjs');
 const approved = (await shared('failures.mjs')).approvedFailure(error);
 if (approved || !root) return approved;
 const pinned = pinnedExport(root, 'failures');
 if (!pinned || pinned === new URL('failures.mjs', onboardingURL).href) return undefined;
 return (await import(pinned)).approvedFailure?.(error);
}

async function isPinnedRerError(error, root) {
 const path = pinnedExport(root, 'errors');
 if (!path) return false;
 const { RerError: PinnedError } = await import(path);
 return typeof PinnedError === 'function' && error instanceof PinnedError;
}

// Older seed guards give these reasons only in prose. Accept the complete
// public diagnostic from the checkout's own class. A code or prefix alone
// could carry archive data, and the original error can have private details.
const erasedSinceBackup = 'Restore refused (erasure_epoch): somebody was erased after the --input backup was made, and it would bring them back. Nothing was changed. Restore the backup given with --journal instead: rer import --input FILE.';
const invalidStructure = 'Import refused before restore: invalid archive structure.';
export async function restoreHookError(error, root, journal) {
 if (!(error instanceof Error) || error instanceof RerError || error.exitCode !== 4) return error;
 const { code } = error;
 const message = code === 'restore_refused' && journal ? erasedSinceBackup : code === 'safety_refusal' ? invalidStructure : undefined;
 if (!message || error.message !== message || !await isPinnedRerError(error, root)) return error;
 return new RerError(code, message, 4);
}

// A deploy run by the launcher can still refuse through the seed's pinned
// controller. Its own words reach the owner, redacted: recognized by class as well as code.
export async function deployHookError(error, root, redact) {
 const kinds = { missing_input: missing, invalid_invocation: invalid, safety_refusal: refuse };
 if (error instanceof RerError || !Object.hasOwn(kinds, error?.code ?? '')) return error;
 return await isPinnedRerError(error, root) ? kinds[error.code](redact(error.message)) : error;
}

export async function lifecycleError(error, store, root) {
 let failure = error, classified = error instanceof RerError;
 if (!(error instanceof RerError)) {
  const transfer = transferDiagnostic(error);
  if (transfer) { classified = true; failure = new RerError('transfer_failed', transfer, 1, { cause: error }); }
  else {
   const approved = await approvedFailureFor(error, root), native = nativeFailure(error), step = store?.state?.step ?? 'Local lifecycle';
   const reason = approved ? undefined : (await import('./kit-reason.mjs')).kitReason(error, store?.redact);
   classified = Boolean(approved ?? reason);
   failure = new RerError(['owner_conflict', 'machine_busy'].includes(approved?.code) ? 'safety_refusal' : 'command_failed', approved?.message ?? (reason && (store?.state?.step ? `${step} failed. ${reason}` : reason)) ?? `${step} failed (${native.class}${native.code ? `, code ${native.code}` : ''}).`, approved?.exitCode ?? 1, { cause: error, childExitCode: approved?.childExitCode, signal: approved?.signal, ...(approved?.d1Import ? { d1Import: approved.d1Import } : {}) });
  }
 }
 const spawn = spawnDiagnostic(error);
 if (!spawn) return failure;
 // Keep native objects as causes, but expose only classified spawn facts. A
 // native message, executable path or argv may contain private application data.
 failure.message = classified ? `${failure.message}\n${spawn}` : spawn;
 return retainSpawnFailure(failure, store);
}

function spawnDiagnostic(error) {
 const seen = new Set();
 while (error && !seen.has(error)) {
  seen.add(error);
  if (/^spawn(?:Sync)?(?: |$)/.test(error.syscall ?? '')) {
   const tool = typeof error.path === 'string' && error.path ? basename(error.path).slice(0, 80).replace(/[\u0000-\u001f\u007f]/g, '') : 'child process';
   const code = /^E[A-Z0-9_]{1,40}$/.test(error.code ?? '') ? error.code : undefined;
   const errno = Number.isSafeInteger(error.errno) && error.errno < 0 ? error.errno : undefined;
   const nativeReason = errno === undefined ? undefined : getSystemErrorMessage(errno);
   const reason = process.platform === 'darwin' && errno === -86 ? 'Bad CPU type in executable' : process.platform === 'darwin' && errno === -85 ? 'Executable damaged or invalid' : code === 'ENOENT' ? 'Executable or interpreter not found' : code === 'ENOEXEC' ? 'Exec format error' : ['EACCES', 'EPERM'].includes(code) ? 'Permission denied' : nativeReason ? nativeReason[0].toUpperCase() + nativeReason.slice(1) : 'Operating system refused execution';
   return `Could not run ${tool}: ${reason} (${[code, errno === undefined ? undefined : `spawn errno ${errno}`].filter(Boolean).join('; ') || 'spawn failed'}).`;
  }
  error = error.cause;
 }
}

function retainSpawnFailure(error, store) {
 if (!store?.logPath) { error.message += ' No capture log was created.'; return error; }
 const message = store.redact(`${error.message}\nFull output: ${store.logPath}`);
 try { store.report(`${error.code}: ${message}`, { logOnly: true }); error.message = message; }
 catch { error.message += ' The private capture log could not be written.'; }
 return error;
}

// Only classified diagnostics reach this boundary: unexpected native messages
// can contain SQL or row values. Name a log only after its failure entry writes.
export function retainTransferFailure(error,store,root) {
 if (spawnDiagnostic(error)) return error;
 if(!store?.logPath){error.message+=' No capture log was created.';return error;}
 try {
  store.report(`${error.code}: ${error.message}`,{logOnly:true});
  error.message+=`\nFull output: ${store.redact(relative(root,store.logPath))}`;
 } catch { error.message+=' The private capture log could not be written.'; }
 return error;
}
