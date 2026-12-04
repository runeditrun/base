import { parseJsonc } from './jsonc.mjs';
import { validateOwnerFields } from './owner-schema.mjs';
import { localOnlyBinding, ownerResources, ownerWorkerName, refuse } from './owner.mjs';
import { withMailInputs } from './mail-inputs.mjs';
import { switchableDefaults } from '../../cli/deploy-settings.mjs';
import { deployProductDirectory } from '../../cli/deploy-product.mjs';
import { deployGuide } from '../../cli/deploy-needs.mjs';
import { importDoor, ownerPairingSettings } from './pairing-inputs.mjs';
import { publicOrigin } from './public-origin.mjs';
import { assert, bindingNames, identifier, validateResources, validateVariables } from './validation.mjs';
import { declaredAt } from './plan-refusal.mjs';

// Inspect binding fields before strict JSON parsing discards repeated keys.
export async function parseOwnerDeclaration(source, {environment = 'production', declarationPath, localOnlyKeys} = {}) {
  const text = String(source);
  const fields = new Set();
  parseJsonc(text, path => {
    const key = JSON.stringify(path);
    if (fields.has(key)) throw Object.assign(new Error('The deployment declaration repeats a JSON field.'), {code:'duplicate-deploy-binding-field'});
    fields.add(key);
  });
  const declaration = JSON.parse(text);
  try {
    const listedBindings = validateOwnerFields(declaration);
    deployProductDirectory(declaration);
    deployGuide(declaration);
    const worker = ownerWorkerName(declaration.project, environment);
    validateResources(ownerResources({worker,environment}, declaration));

    // Validate each original variable. Only a supported public default can
    // share its secret's binding; domain mail supplies its own public bindings.
    const effective = withMailInputs(declaration);
    const local = localOnlyBinding(declaration, localOnlyKeys) ?? (effective !== declaration && localOnlyBinding(effective, localOnlyKeys));
    if (local) throw refuse('local-only-binding', 'binding', local);
    const bindings = effective === declaration ? listedBindings : bindingNames(effective);
    publicOrigin(declaration);
    if (declaration.originVar !== undefined) {
      assert(identifier(declaration.originVar) && declaration.originVar !== importDoor && !bindings.has(declaration.originVar)
        && !Object.hasOwn(declaration.vars ?? {}, declaration.originVar), 'invalid-owner-origin-variable');
    }
    const defaults = await switchableDefaults(effective);
    for (const name of [...Object.keys(defaults), ...ownerPairingSettings]) {
      if (bindings.get(name) === 'secret') bindings.delete(name);
    }
    validateVariables(declaration.vars, bindings);
  } catch (error) {
    throw declaredAt(error, declaration, {path:declarationPath, listed:new Set(Array.isArray(declaration?.secrets) ? declaration.secrets.map(item => item?.binding) : [])});
  }
  return declaration;
}
