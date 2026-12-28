import { resolve, join } from 'node:path';
import { ownerStateTarget, readOwnerState } from '../modules/deploy-kit/owner.mjs';
import { declarationFor } from './deploy-declaration.mjs';
import { hookState, ownRecordExists } from './deploy-hook-record.mjs';
import { finishPublicWorker, finishUpload, keepRecord, ownHook, unidentifiedFirstUpload, unreadableRecord, usesOwnerKit } from './deploy-outcome.mjs';
import { deployAgain } from './deploy-inputs.mjs';
import { unidentifiedFirst } from '../modules/deploy-kit/first-owner-claim.mjs';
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
 const state = await readOwnerState(statePath,target), {pendingUpload, owned} = state;
 if (pendingUpload || owned.publicWorker?.pending) return {worker:owned.publicWorker?.pending ? 'public Worker' : 'Worker', unidentified:unidentifiedFirst(state)};
}

// Keep the refusal and exit status, without any instructions that assume the
// previous upload had no effect. Never use a native exception as public text.
export async function pendingPreflightFailure(project, options, error) {
 if (project.profile !== 'first-party' || options.dryRun || options.remove || options.pair || options.unpair || options.business || options.setSecret ||
     options.unsetSecret || options.rotateSecret || options.reopenInstallationKey || options.putBack || options.versionOnly ||
     !(error instanceof RerError) || error.message.includes(keepRecord)) return error;
 const again = deployAgain(options);
 let status, next;
 try {
  const pending = await pendingRecord(project, options);
  if (!pending) return error;
  const {worker, unidentified} = pending;
  status = `The recorded ${worker} upload is still pending verification.`;
  next = !usesOwnerKit(project.adapter) ? ownHook : unidentified ? unidentifiedFirstUpload(again) : `Resolve the reason above first.\n${(worker === 'Worker' ? finishUpload : finishPublicWorker)(again)}`;
 } catch {
  status = 'The deployment record could not be read or validated. Whether an upload is pending is unknown.';
  next = unreadableRecord(again);
 }
 const reason = error.pendingReason ?? `Deploy stopped before verification (${error.code}).`;
 return new RerError(error.code, `${reason}\n${status}\n${next}`, error.exitCode, {step:error.step});
}
