// Pins through 0.2.204 refuse to start while any listening process has its
// working directory at the checkout, such as an agent's browser started there.
// The pin's own inspection still decides; a listener it names only for that
// reason is set aside unless its command line runs something in the checkout,
// and this launcher's inspection then looks at the remaining listeners.
import { realpath } from 'node:fs/promises';
import { namesCheckout } from '../../onboarding/process-command.mjs';
import * as current from '../../onboarding/process-diagnostics.mjs';

const location = new URL(import.meta.url).searchParams.get('pinned');
const pinned = await import(`${location}?pinned`);
const { commandFailure } = await import(new URL('./failures.mjs', location).href);

export const { inspectionContext, listenerOwnership, listenerPorts, listeners, listeningPorts, portListener, processCwd, processName, searchContext, uncheckedInspection } = pinned;

export async function localProcessConflict(root, savedOrigin, context = pinned.inspectionContext()) {
 const conflict = await pinned.localProcessConflict(root, savedOrigin, context);
 if (conflict?.reason !== 'this checkout' || await namesCheckout(conflict.pid, await realpath(root))) return conflict;
 try { return await current.localProcessConflict(root, savedOrigin, context); }
 catch (error) {
  // The pin recognises an inspection it could not finish only by its own failures.
  if (current.uncheckedInspection(error)) throw commandFailure(error.message, { ownershipUnchecked: true });
  throw error;
 }
}
