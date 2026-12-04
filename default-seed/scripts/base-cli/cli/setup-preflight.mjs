import { invalid, missing } from './errors.mjs';
import { savedSetupAnswers } from './setup-answers.mjs';
import { shellQuote } from './node-runtime-cache.mjs';
import { rerInvocation } from './shared.mjs';

export function generatedSetupSecrets(manifest, declaration) {
 const bindings = declaration && new Set((Array.isArray(declaration.secrets) ? declaration.secrets : []).map(item => item?.binding));
 return (manifest?.fields ?? []).filter(field => field.kind === 'secret' &&
  (field.generate || (!bindings && field.localDefault?.generate)) && (!bindings || bindings.has(field.name)))
  .map(field => field.name);
}

export function generatedSetupNotice(names) {
 return `rer generates ${names.join(', ')}. You do not need to supply ${names.length === 1 ? 'a value' : 'values'}.`;
}

export async function requireDeploySetup(project) {
 const names = project.adapter.deploySetupAnswers;
 if (names === undefined) return;
 const safe = new Set(project.setupManifest?.fields.filter(field => field.kind !== 'secret').map(field => field.name));
 if (!Array.isArray(names) || !names.length || new Set(names).size !== names.length || names.some(name => !safe.has(name)))
  throw invalid('commandAdapter.deploySetupAnswers must list distinct nonsecret setup manifest field names.');
 const saved = await savedSetupAnswers(project, project.setupSeed.model);
 const answers = { ...await project.adapter.input?.defaults?.(project.root), ...saved };
 const absent = names.filter(name => !saved || typeof answers[name] !== 'string' || !answers[name].trim());
 if (!absent.length) return;
 throw missing(`This seed’s deploy hook reads saved setup answers for ${absent.join(', ')}. Run ${rerInvocation()} setup --answers FILE --cwd ${shellQuote(project.root)} first with those fields in the private answers file.`);
}
