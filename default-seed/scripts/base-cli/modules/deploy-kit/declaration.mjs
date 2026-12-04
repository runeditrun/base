import { parseJsonc } from './jsonc.mjs';
import { validateImportDoorDefaults } from './pairing-inputs.mjs';

// Inspect binding fields before strict JSON parsing discards repeated keys.
export function parseOwnerDeclaration(source) {
  const text = String(source);
  const fields = new Set();
  parseJsonc(text, path => {
    const key = JSON.stringify(path);
    if (fields.has(key)) throw Object.assign(new Error('The deployment declaration repeats a JSON field.'), {code:'duplicate-deploy-binding-field'});
    fields.add(key);
  });
  const declaration = JSON.parse(text);
  validateImportDoorDefaults(Array.isArray(declaration?.secrets) ? declaration.secrets : [], declaration?.vars ?? {});
  return declaration;
}
