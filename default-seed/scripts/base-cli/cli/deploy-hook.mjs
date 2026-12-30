import { providerFailure } from '../modules/deploy-kit/diagnostics.mjs';
import { finishChecks, finishUnanswered, ownHook, unansweredCheck } from './deploy-outcome.mjs';
import { workersScopeMessage } from './deploy-secret-error.mjs';
import { nameWait } from '../modules/deploy-kit/deploy.mjs';
import { readinessWindow } from '../modules/deploy-kit/readiness-window.mjs';
import { edgeRollMs, NEW_NAME_MS, waitHealth, workersDev } from '../modules/deploy-kit/health-request.mjs';
import { isLoopbackHost } from '../modules/operator-auth/loopback.mjs';

// A custom deploy hook owns its upload and whatever record it keeps of it. It
// returns { deployed: true, origin }; rer claims the owner only once that
// origin's /health names the commit this run deployed. The origin is https
// (http only on loopback), since the claim sends the one-time setup token there.
export function hookOrigin(deployed, again) {
 const url = deployed?.deployed === true && typeof deployed.origin === 'string' && URL.canParse(deployed.origin) ? new URL(deployed.origin) : undefined;
 if (url?.protocol === 'http:' && !isLoopbackHost(url.hostname)) throw hookFailure(`The deploy hook reported its deployment at ${url.origin}, which is not https, so rer sent it nothing and claimed no owner. Make the hook return its https origin${again ? `, then run ${again} again` : ''}.`);
 if (url && (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === deployed.origin) return url.origin;
 throw hookFailure(`The deploy hook finished without reporting a live deployment, so rer claimed no owner. A deploy hook returns { deployed: true, origin } once its upload is live. Check the hook's output above, fix the hook${again ? `, then run ${again} again` : ''}.`);
}

export async function waitForSource({ origin, sourceSha, versionId, propagation, newName, report, again, signal }) {
 // The original kit upload never gets a fresh deadline. A verified successor
 // (for example after token retirement) keeps the build fingerprint.
 const {fingerprint} = propagation ?? {};
 const kept = propagation?.uploaded && propagation.versionId === versionId ? propagation.window : undefined;
 const window = kept ?? (newName && workersDev(origin) ? readinessWindow({ signal }) : undefined);
 const expected = { sourceSha, ...(versionId ? { versionId } : {}), ...(fingerprint ? {fingerprint} : {}) };
 try {
  const result = await waitHealth({ origin, signal, expected, window, ...(kept ? {} : { newName, onWaiting: report && nameWait(report) }), retryIdentityMismatch: !fingerprint,
   request: (url, init) => globalThis.fetch(url, init) });
  signal?.throwIfAborted();
  if (window && window.remaining() <= 0) throw Object.assign(new Error('health-timeout'), {attempts:result.attempts});
 } catch (error) {
  signal?.throwIfAborted();
  const last = error.attempts?.at(-1);
  let named, version;
  try { const identity = JSON.parse(last.body).deployment; named = identity?.sourceSha; version = identity?.versionId; } catch {}
  const seen = !last || last.status === null ? 'it did not answer'
   : last.status !== 200 ? `its last answer was HTTP ${last.status}`
   : typeof named === 'string' && /^[0-9a-f]{7,64}$/.test(named) ? `it still answers for commit ${named.slice(0, 12)}${typeof version === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(version) ? `, Worker version ${version}` : ''}`
   : 'it answers without a deploy identity';
  const bound = kept ? 'remaining activation window' : window && (!last || [null, 404].includes(last.status)) ? `${NEW_NAME_MS / 60000} minutes a new address gets` : `${edgeRollMs(origin) / 1000}-second finalization wait`;
  const identity = [`commit ${sourceSha.slice(0, 12)}`, versionId && 'recorded Worker version', fingerprint && 'build fingerprint'].filter(Boolean).join(', ');
  throw hookFailure(`The deploy hook reported a deployment at ${origin}, but its /health did not confirm the expected identity (${identity}) within the ${bound} (${seen}; ${last?.errorClass ?? 'health-timeout'}), so rer stopped before owner finalization. Check that the hook uploaded this build and that /health answers deploymentHealth(env)${again ? `, then run ${again} again` : ''}.`);
 }
}

function hookFailure(message) {
 return Object.assign(new Error(message), { hookFailure: true });
}

// Inspection can fail after the kit has already committed the receipt. Name
// only classified causes and provider facts, without generic retry advice.
export function hookVerificationFailure(error, step, redact, again) {
 const cause = /^[a-zA-Z0-9_-]{1,120}$/.test(error.message) ? error.message : 'verification incomplete';
 const unanswered = cause === 'provider-transport-failed';
 const reason = error.hookFailure ? error.message : `Deploy ${unanswered ? 'not confirmed' : 'failed'} at ${step}: ${cause}.`;
 const detail = [reason, unanswered && unansweredCheck(), workersScopeMessage(error), providerFailure(error, redact, {readOnly:true})].filter(Boolean);
 return redact([...detail, again ? (unanswered ? finishUnanswered : finishChecks)(again) : ownHook].join('\n'));
}
