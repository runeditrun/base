import { parseJsonc } from './jsonc.mjs';

// Inspect binding fields before strict JSON parsing discards repeated keys.
export function parseOwnerDeclaration(source) {
  const text = String(source);
  const fields = new Set();
  parseJsonc(text, path => {
    if (path[0] !== 'vars' && path[0] !== 'secrets') return;
    const key = JSON.stringify(path);
    if (fields.has(key)) throw Object.assign(new Error('The deployment declaration repeats a field in vars or secrets.'), {code:'duplicate-deploy-binding-field'});
    fields.add(key);
  });
  return JSON.parse(text);
}
