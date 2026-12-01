import { rerInvocation } from '../../onboarding/rer-invocation.mjs';

export function businessCommand(verb) {
 return `${rerInvocation()} business ${verb}`;
}
