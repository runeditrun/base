// Where a refused plan entry is declared: the deploy declaration's file and key path, beside the rule
// validation.mjs named. Names only: a value is never read into the text.
import { MAIL_INPUTS } from './mail-inputs.mjs';

const KEYS = { 'D1 database': 'd1', 'R2 bucket': 'r2', 'KV namespace': 'kv', queue: 'queues', 'Durable Object': 'durableObjects', secret: 'secrets', service: 'services' };
const listedIn = (declaration, key, name) => Array.isArray(declaration[key]) && declaration[key].some(item => item?.binding === name);

/** The same error with `detail` naming where the declaration declares the refused entry, for the person to edit.
 * `listed`: the secret bindings the file itself lists, when the declaration rer plans from adds more (mail-inputs.mjs). */
export function declaredAt(error, declaration, { path = 'deploy.json', listed } = {}) {
  const [kind, name] = typeof error?.resource === 'string' ? [error.resource.slice(0, error.resource.indexOf(':')), error.resource.slice(error.resource.indexOf(':') + 1)] : [];
  // Every other refused entry (validation.mjs): the declaration key that lists it, when the file lists it.
  if (kind !== 'var') return Object.values(KEYS).includes(kind) && listedIn(declaration, kind, name) ? Object.assign(error, { detail: `${error.detail ? `${error.detail} ` : ''}Declared in ${path} ${kind} (binding ${name}).` }) : error;
  if (error.message !== 'invalid-public-variable') return error;
  const vars = declaration.vars && typeof declaration.vars === 'object' ? declaration.vars : {};
  const at = Object.hasOwn(vars, error.variable ?? name) ? `${path} vars.${name}` : declaration.originVar === (error.variable ?? name) ? `${path} originVar (the origin rer binds as ${name})` : `the public variables rer plans for ${path}`;
  if (error.rule === 'name') return Object.assign(error, { detail: `${at}: ${name} is not an identifier (letters, digits and underscores, not starting with a digit), so it cannot be a Worker variable. Rename it.` });
  if (error.rule === 'value') return Object.assign(error, { detail: `${at}: the value is not text, so it cannot be a Worker variable (the value is not printed). Write it as a JSON string.` });
  if (error.collidesWith === 'rer') return Object.assign(error, { detail: `${at}: rer binds ${name} itself (the deployed source and version), and a Worker binding name is used once. Rename ${name}.` });
  const key = KEYS[error.collidesWith];
  const added = key === 'secrets' && listed && !listed.has(name) && MAIL_INPUTS.includes(name);
  const other = added ? `the optional secret rer declares for Base's mail input ${name}` : listedIn(declaration, key, name) ? `${path} ${key} (binding ${name})` : `a ${error.collidesWith} binding named ${name}`;
  const fix = key === 'secrets'
    ? `To keep vars.${name} as the public default that a supplied ${name} replaces, add "${name}" to publicSettings in ${path} and give its secrets entry "optional": true; otherwise remove one of the two.`
    : `Rename one of the two.`;
  return Object.assign(error, { detail: `${name} is declared twice: ${at} (a public variable) and ${other} (a ${error.collidesWith}). A Worker binding name is used once. ${fix}` });
}
