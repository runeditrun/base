import { parseJsonc } from './jsonc.mjs';
import { validateHookPreflightFields, validateOwnerFields, validateOwnerVariables } from './owner-schema.mjs';
import { localOnlyBinding, ownerResources, ownerWorkerName, refuse } from './owner.mjs';
import { withMailInputs } from './mail-inputs.mjs';
import { switchableDefaults } from '../../cli/deploy-settings.mjs';
import { publicOrigin } from './public-origin.mjs';
import { bindingNames, validateResources } from './validation.mjs';
import { declaredAt } from './plan-refusal.mjs';

export function parseOwnerDeclaration(source, options) {
  return parseDeclaration(source, options, validateOwnerFields);
}

export function parseHookPreflight(source, options) {
  return parseDeclaration(source, options, validateHookPreflightFields);
}

// Inspect binding fields before strict JSON parsing discards repeated keys.
async function parseDeclaration(source, {environment = 'production', declarationPath, localOnlyKeys} = {}, validateFields) {
  const text = String(source);
  const fields = new Set();
  parseJsonc(text, path => {
    const key = JSON.stringify(path);
    if (fields.has(key)) throw Object.assign(new Error('The deployment declaration repeats a JSON field.'), {code:'duplicate-deploy-binding-field'});
    fields.add(key);
  });
  const declaration = JSON.parse(text);
  try {
    const listedBindings = validateFields(declaration);
    const worker = ownerWorkerName(declaration.project, environment);
    validateResources(ownerResources({worker,environment}, declaration));

    // Validate each original variable. Only a supported public default can
    // share its secret's binding; domain mail supplies its own public bindings.
    const effective = withMailInputs(declaration);
    const local = localOnlyBinding(declaration, localOnlyKeys) ?? (effective !== declaration && localOnlyBinding(effective, localOnlyKeys));
    if (local) throw refuse('local-only-binding', 'binding', local);
    const bindings = effective === declaration ? listedBindings : bindingNames(effective);
    publicOrigin(declaration);
    validateOwnerVariables(declaration, bindings, await switchableDefaults(effective));
  } catch (error) {
    throw declaredAt(error, declaration, {path:declarationPath, listed:new Set(Array.isArray(declaration?.secrets) ? declaration.secrets.map(item => item?.binding) : [])});
  }
  return declaration;
}
