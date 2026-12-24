// Finishes the upload of every answer a seed's Worker gives. withDemo (./index.mjs) mounts it on the Worker every seed
// exports, so a tool's own answer never has to remember it.
import { finishUpload } from '../operator-auth/rejected-response.mjs';

/** An answer that leaves while its request body is unread makes local workerd close the connection. `rer dev` can then
 * answer that call, or the next one on the same connection, with a plain-text 500 "Network connection lost". The answer
 * itself stays as the tool gave it, also when the Worker throws. */
export function withFinishedUploads(worker) {
  if (typeof worker?.fetch !== 'function') return worker;
  return Object.assign(Object.create(Object.getPrototypeOf(worker)), worker, {
    async fetch(request, env, execution) {
      try { return await worker.fetch(request, env, execution); } finally { await finishUpload(request); }
    },
  });
}
