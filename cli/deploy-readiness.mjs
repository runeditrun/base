import { providerFailure } from '../modules/deploy-kit/diagnostics.mjs';
import { finishRecordedChange, ownHook } from './deploy-outcome.mjs';
import { workersScopeMessage } from './deploy-secret-error.mjs';

// Mutation readiness errors carry confirmed state separately from the hosted
// response. Only show that response through the command's existing redactor.
// `again`: the plain deploy command, absent when a custom hook would run instead.
export function mutationReadinessFailure(error, redact, again) {
 if (!error.secretChange) return undefined;
 const { bindings } = error.secretChange, binding = bindings.join(', ');
 const last = error.attempts?.at(-1);
 const status = !last ? '' : last.status == null ? ' No HTTP response.' : ` HTTP ${last.status}.`;
 const first = redact(String(last?.body ?? '').split(/[\r\n]/, 1)[0]).slice(0, 256);
 const state = error.ownerFinalization
  ? `Owner ${error.owner === 'kept' ? 'already claimed and kept' : 'claimed'}; setup token retirement was applied and its new Worker version recorded.`
  : `The secret change for ${binding} was applied and its new Worker version recorded.`;
 const step = error.ownerFinalization ? 'owner claim/token retirement' : `secret change for ${binding}`;
 const reason = /^[a-zA-Z0-9_-]{1,120}$/.test(error.message) ? error.message : 'health-check-failed';
 const detail = workersScopeMessage(error, redact) ?? providerFailure(error, redact, {readOnly:true});
 const message = `${state} Hosted readiness failed after ${step} (${reason}).${status}${first ? ` First response line: ${first}` : ''}`;
 return redact([message, detail, again ? finishRecordedChange(again) : ownHook].filter(Boolean).join('\n'));
}
