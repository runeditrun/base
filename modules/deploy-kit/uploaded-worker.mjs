import { readinessAPI } from './readiness-window.mjs';
import { activeWorker, deployedFingerprint } from './worker.mjs';
import { assert, uuid } from './validation.mjs';
import { definiteProviderRefusal } from './provider.mjs';

/** Normalize the version identity returned by the script upload endpoint. */
export function uploadVersionId(upload) {
 const rawVersion = typeof upload?.deployment_id === 'string' ? upload.deployment_id.toLowerCase() : upload?.deployment_id;
 // The legacy upload API also returns the UUID without separators (Wrangler
 // normalizes this field before treating it as its uploaded version ID).
 const versionId = typeof rawVersion === 'string' && /^[a-f0-9]{32}$/i.test(rawVersion) ? rawVersion.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5').toLowerCase() : rawVersion;
 if (versionId !== undefined) assert(uuid(versionId), 'invalid-upload-version');
 return versionId;
}

// The deployment list can name the upload before the version endpoint can read it.
// A secret successor inferred from history gets only the existing version-missing allowance.
export const versionNotYetReadable = (error, worker, versionId, {allowMissingWorker = true} = {}) => uuid(versionId) && error.status === 404
 && error.providerCall?.operation === `GET /workers/scripts/${worker}/versions/${versionId}`
 && error.providerRefusal?.errors?.some(item => item.code === 100146 || allowMissingWorker && item.code === 10007);

const timeoutCode = 'uploaded-worker-timeout';
const uploadTimeout = (worker, versionId) => Object.assign(new Error(timeoutCode), {
 code:timeoutCode, resource:`worker:${worker}`,
 detail:versionId ? `Cloudflare did not make uploaded version ${versionId} of Worker ${worker} readable before the upload deadline.`
  : `Cloudflare did not confirm the upload of Worker ${worker} before the upload deadline.`,
});
const readbackExpired = (error, window) => !window.signal?.aborted && window.remaining() <= 0
 && (error.message === timeoutCode || error.message === 'provider-transport-failed');

/** Read an exact version returned by this run's Versions API upload. */
export async function readUploadedVersion(api, worker, versionId, window) {
 assert(uuid(versionId), 'invalid-upload-version');
 const bounded = readinessAPI(api, window, timeoutCode);
 while (window.remaining() > 0) {
  try { return await bounded.request(`/workers/scripts/${worker}/versions/${versionId}`); }
  catch (error) {
   if (readbackExpired(error, window)) break;
   if (!versionNotYetReadable(error, worker, versionId)) throw error;
  }
  await window.pause();
 }
 throw uploadTimeout(worker, versionId);
}

// Poll only the missing fresh Worker or the exact pre-upload version. A new
// unrelated version is drift, even during propagation; provider errors fail.
export async function uploadedWorker({ api, worker, upload, previous, fingerprint, window }) {
 const versionId = uploadVersionId(upload);
 const bounded = readinessAPI(api, window, timeoutCode);
 while (window.remaining() > 0) {
  let current;
  try { current = await activeWorker(bounded, worker); }
  catch (error) {
   if (readbackExpired(error, window)) break;
   if (!versionNotYetReadable(error, worker, versionId)) throw error;
   await window.pause(); continue;
  }
  if (current && (!versionId || current.versionId === versionId) && deployedFingerprint(current.settings) === fingerprint) return current;
  const prior = previous && current?.versionId === previous.versionId && current.deploymentId === previous.deploymentId && current.etag === previous.etag;
  assert(!current || prior || current.versionId === versionId, 'uploaded-worker-drift');
  await window.pause();
 }
 throw uploadTimeout(worker, versionId);
}

/** After an upload whose answer did not settle it: the live Worker once `matches` proves it is that
 * upload, or undefined when the window ends, another version serves, or a read is refused. Reads only. */
export async function landedUpload({ api, worker, previous, matches, window }) {
 const bounded = readinessAPI(api, window, timeoutCode);
 while (window.remaining() > 0) {
  try {
   const current = await activeWorker(bounded, worker);
   if (matches(current)) return current;
   if (current && !(current.versionId === previous?.versionId && current.deploymentId === previous.deploymentId && current.etag === previous.etag)) return undefined;
  } catch (error) {
   window.signal?.throwIfAborted();
   // The provider may still be failing. Only its definite refusal ends the wait early.
   const versionId = error.providerCall?.operation?.split('/').at(-1);
   if (definiteProviderRefusal(error) && !versionNotYetReadable(error, worker, versionId)) return undefined;
  }
  await window.pause();
 }
 return undefined;
}
