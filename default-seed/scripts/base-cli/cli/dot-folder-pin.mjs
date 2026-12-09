import { access, readFile } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { refuse } from './errors.mjs';

// The dev server denies rer's private folders by name. A checkout whose own path
// runs through one (an agent's .rer/run-seed) is served by rer's development
// runtime, which since 0.2.167 judges only what is inside the checkout. A seed
// that still pins an older rer carries the older runtime, and its Vite then
// refuses the app's own entry mid-start ("Failed to load url /src/server.dev.ts").
// Say so before anything starts.
const privateNames = ['.rer', '.seed', 'exports'];
// The names `rer clone` refuses as a destination's ancestor: rer's own dot folders. Other dot folders (a company's .orchestrator) serve any seed.
export const privateDotNames = privateNames.filter(name => name.startsWith('.'));
const servesFromContainer = ['node_modules/@runeditrun/rer/onboarding', 'scripts/base-onboarding'];
const exists = path => access(path).then(() => true, () => false);

export async function dotFolderPinRefusal(root, verbs, verb) {
 if (!verbs.includes(verb)) return undefined;
 const parts = root.split(sep), index = parts.findIndex((name, at) => at < parts.length - 1 && privateNames.includes(name.toLowerCase()));
 if (index < 0) return undefined;
 for (const folder of servesFromContainer) {
  if (!await exists(join(root, folder, 'development-runtime.mjs'))) continue;
  if (await exists(join(root, folder, 'development-file-scope.mjs'))) return undefined;
  const pinned = folder.startsWith('node_modules') ? (await readFile(join(root, 'node_modules/@runeditrun/rer/package.json'), 'utf8').then(JSON.parse, () => ({}))).version : undefined;
  const target = join(dirname(parts.slice(0, index + 1).join(sep)), basename(root));
  return refuse(`This checkout sits under a "${parts[index]}" folder and its ${pinned ? `pinned rer ${pinned}` : 'bundled rer'} cannot serve from there (rer 0.2.167 and later can): move it with mv ${JSON.stringify(root)} ${JSON.stringify(target)}, then run rer ${verb} from there.`);
 }
 return undefined;
}
