import { rerInvocation } from '../shared.mjs';

export function businessCommand(verb) {
 return `${rerInvocation()} business ${verb}`;
}
