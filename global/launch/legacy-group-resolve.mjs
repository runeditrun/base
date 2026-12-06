import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = new URL(import.meta.url).searchParams.get('package');
const pinnedGroup = pathToFileURL(join(directory, 'onboarding/owned-group.mjs')).href;

export function resolve(specifier, context, nextResolve) {
 if (specifier === './owned-group.mjs' && new URL(specifier, context.parentURL).href === pinnedGroup) {
  return { url: new URL('../../onboarding/owned-group.mjs', import.meta.url).href, shortCircuit: true };
 }
 return nextResolve(specifier, context);
}
