import { mutatingDeploy } from './deploy-outcome.mjs';
import { humanError } from './human-error.mjs';
import { handleBrokenPipes } from './stdio.mjs';
import { exportSummary } from './export-summary.mjs';
import { importSummary, importNotices } from './import-summary.mjs';
export function output(options) {
 handleBrokenPipes();
 let finished = false;
 // A bounded child retains the caller's human progress but sends its closing
 // outcome as data, so only the drained outer workflow renders the result.
 const structuredResult = options.json || process.env.RER_BOUNDED_OUTPUT === '1';
 // Pipes can accept only part of a synchronous write (512 bytes on macOS).
 // Writable streams queue every byte under backpressure; the entry points set
 // exitCode so Node drains that queue before exiting naturally.
 const write = (fd, text) => { const stream = fd === 1 ? process.stdout : process.stderr; if (!stream.destroyed) stream.write(text); };
 return {
  event(event, details = {}) { write(1, JSON.stringify({ version: 1, verb: options.verb ?? 'unknown', event, ...details }) + '\n'); },
  human(text) { write(1, text + '\n'); },
  progress(text) { write(2, text); },
  localOperationWait(text, details) {
   if (details && process.env.RER_BOUNDED_OUTPUT === '1') this.event('waiting', { phase: 'local-operation', localOperation: details });
   else if (options.json) this.event('waiting', { phase: 'local-operation', message: text.trimEnd() });
   else this.progress(text);
  },
  result(ok, exitCode, details = {}) {
   if (finished) throw Error('Duplicate CLI result'); finished = true;
   if (structuredResult) this.event('result', { ok, exitCode, ...details });
   // A finished export ends with one line naming its archive; the receipt is --json data.
   else if (options.verb === 'export' && (ok || details.hostedExport) && exportSummary({ ...details, exitCode })) this.human(exportSummary({ ...details, exitCode }));
   else if (ok && options.verb === 'import' && (importSummary(details) || importNotices(details))) this.human(importSummary(details) || ('import: complete (exit 0)\n' + importNotices(details)));
   else if (!['describe', 'check', 'dev', 'preview', 'setup', 'logs'].includes(options.verb) || !ok) this.human(`${options.verb}: ${!ok ? 'failed' : details.complete === false ? 'applied, not complete yet' : 'complete'} (exit ${exitCode})`);
  },
  error(error) {
   if (structuredResult) this.event('error', { code: error.code, message: error.message, exitCode: error.exitCode, ...(!options.json && error.humanMessage ? { humanMessage: error.humanMessage } : {}), ...(error.availableDeployments ? { environment: error.environment, availableDeployments: error.availableDeployments } : {}), ...(error.siteDeploy ? {siteDeploy:error.siteDeploy} : {}), ...(error.nextSteps ? {nextSteps:error.nextSteps} : {}), ...(error.step ? { step: error.step } : {}), ...(error.setupAttempt ? { setupAttempt: error.setupAttempt } : {}), ...(error.d1Import ? {d1Import:error.d1Import} : {}), ...(error.localOperation && process.env.RER_BOUNDED_OUTPUT === '1' ? { localOperation: error.localOperation } : {}) });
   else write(2, humanError(error, { suggestRetry: !mutatingDeploy(options) }) + '\n');
  },
 };
}
