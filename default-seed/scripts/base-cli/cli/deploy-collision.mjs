import { collisionAdvice, collisionCodes } from '../modules/deploy-kit/collision-advice.mjs';
import { deployDiagnostic } from '../modules/deploy-kit/diagnostics.mjs';

// The advice for a name-collision refusal, or undefined for any other failure. Written from this checkout's own
// standard deploy record; the resource may be one the company runs on, so it never says to remove it.
export async function collisionNote({ error, root, environment, redact }) {
 const code = deployDiagnostic(error, redact)?.code ?? error?.message;
 if (!collisionCodes.includes(code)) return undefined;
 const resource = /^[a-z0-9]+:[a-z0-9.-]+$/.test(String(error.resource)) ? String(error.resource) : undefined;
 return redact(await collisionAdvice({ resource, environment, homes: [root] }));
}
