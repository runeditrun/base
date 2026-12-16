import { resolve, join } from 'node:path';
import { ownerStateTarget, readOwnerState } from '../modules/deploy-kit/owner.mjs';
import { declarationFor } from './deploy-declaration.mjs';
import { hookState, ownRecordExists } from './deploy-hook-record.mjs';
import { reconcileDeployment } from './deploy-outcome.mjs';
import { RerError } from './errors.mjs';

// A refusal can precede even the credential and mail checks. Consult only
// this checkout's validated record. Offline identity never authorizes a write.
async function pendingRecord({root, adapter}, options) {
 const environment = options.environment ?? 'production';
 const path = await hookState(root, environment);
 if (!path && !await ownRecordExists(root, environment)) return;
 const statePath = resolve(root, path ?? join('.rer', 'deploy', environment + '.json'));
 const {value:{project}} = await declarationFor(root, adapter, options);
 const target = await ownerStateTarget({}, {project, environment, statePath, offline:true});
 // An existing record or explicit hook pointer was seen above. Losing the
 // record during lookup cannot establish that there was no upload.
 if (!target.accountId) throw new Error('missing-owner-state');
 const {pendingUpload, owned} = await readOwnerState(statePath,target);
 if (pendingUpload || owned.publicWorker?.pending) return owned.publicWorker?.pending ? 'public Worker' : 'Worker';
}

// Keep the refusal and exit status, without any instructions that assume the
// previous upload had no effect. Never use a native exception as public text.
export async function pendingPreflightFailure(project, options, error) {
 if (project.profile !== 'first-party' || options.dryRun || options.remove || options.pair || options.setSecret ||
     options.unsetSecret || options.rotateSecret || options.reopenInstallationKey || options.putBack || options.versionOnly ||
     !(error instanceof RerError) || error.message.includes(reconcileDeployment)) return error;
 let status;
 try {
  const worker = await pendingRecord(project, options);
  if (!worker) return error;
  status = `The recorded ${worker} upload is still pending verification.`;
 } catch {
  status = 'The deployment record could not be read or validated. Whether an upload is pending is unknown.';
 }
 const reason = error.pendingReason ?? `Deploy stopped before verification (${error.code}).`;
 return new RerError(error.code, `${reason}\n${status}\n${reconcileDeployment}`, error.exitCode, {step:error.step});
}
