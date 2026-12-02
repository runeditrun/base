import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rerInvocation, shared } from './shared.mjs';
import { invalid, RerError } from './errors.mjs';

// The company setup requirements a seed declares. Production deploy checks
// them, and rer clone marks them among the setup questions. They cover:
// - a public setup field Base's Business-field table maps to the company's name
//   (APP_NAME, BUSINESS_NAME, ...) or time zone (WORKSPACE_TIMEZONE, TIMEZONE, ...):
//   a name or zone left empty or at its default. A company can keep the seed's
//   own APP_NAME by setting a separate company name.
// - a required key src/first-run.json takes: its content left empty, or every
//   member of a requiresAny group left empty.
const roles = { display_name: 'name', timezone: 'time zone' };

export async function companyFields(fields) {
 const { BUSINESS_FIELD_INPUTS } = await shared('schema/business-field-inputs.mjs');
 return fields.filter(field => field && field.kind !== 'secret' && typeof field.name === 'string' && !/TAGLINE/.test(field.name)).flatMap(field => {
  const role = Object.keys(roles).find(key => field.businessField === key || field.businessField === undefined && BUSINESS_FIELD_INPUTS[key].includes(field.name.toUpperCase()));
  return role ? [{ field, role: roles[role] }] : [];
 });
}

const readJson = async path => {
 try { return JSON.parse(await readFile(path, 'utf8')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw Error(`${path} is not valid JSON; restore it from git.`); }
};
// Spool shipped this label-only declaration before requiresAny existed. Its
// first-project hook reads these three names in order. Other seeds' unmarked
// inputs keep their individual requirements.
async function legacyGroups(root, takes) {
 const names = ['projectName', 'website', 'name'];
 if (Object.keys(takes).length !== names.length ||
     !names.every(key => takes[key]?.label && Object.keys(takes[key]).length === 1)) return [];
 const seed = await readJson(join(root, 'seed.json'));
 return seed?.id === 'errors-workbench' ? [names] : [];
}

export const firstRunTakes = async root => {
 const firstRun = await readJson(join(root, 'src/first-run.json'));
 const takes = firstRun?.takes && typeof firstRun.takes === 'object' && !Array.isArray(firstRun.takes) ? firstRun.takes : {};
 const requiresAny = firstRun?.requiresAny === undefined ? await legacyGroups(root, takes) : firstRun.requiresAny;
 if (!Array.isArray(requiresAny) || requiresAny.some(group => !Array.isArray(group) || group.length < 2 ||
  new Set(group).size !== group.length || group.some(key => typeof key !== 'string' || !Object.hasOwn(takes, key))))
  throw invalid('src/first-run.json requiresAny must be a list of groups, each listing at least two distinct keys declared in takes.');
 const alternatives = new Set(requiresAny.flat());
 const required = Object.keys(takes).filter(key => {
  const field = takes[key];
  return field?.default === undefined && field?.optional !== true && field?.required !== false &&
   (!alternatives.has(key) || field?.required === true);
 });
 const nameAssumed = typeof firstRun?.contentNameAssumed === 'boolean' ? firstRun.contentNameAssumed : undefined;
 return { takes, required, requiresAny, nameAssumed, content: firstRun?.content && typeof firstRun.content === 'object' ? firstRun.content : {} };
};
export const seedName = async root => (await readJson(join(root, 'seed.json')))?.name;

const empty = value => value === undefined || value === null || (typeof value === 'string' && !value.trim())
 || (Array.isArray(value) && !value.length) || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length);
const plain = value => String(value ?? '').trim().toLowerCase();

// Each company requirement that setup has yet to satisfy, with the
// answers-file line that sets it. `answers` are the setup answers this checkout
// holds (declared defaults, then its committed brand, then saved setup answers).
export async function seedDefaults(root, manifest, answers, active = () => true) {
 const own = await seedName(root), found = [], company = await companyFields(manifest?.fields ?? []);
 const visible = company.filter(({ field }) => active(field.name));
 const isProductName = field => field.name.toUpperCase() === 'APP_NAME';
 const isNameDefault = (field, value) => [own, field.default].some(name => name && plain(name) === plain(value));
 const hasCompanyName = visible.some(({ field, role }) => {
  const value = answers[field.name];
  return role === 'name' && !isProductName(field) && !empty(value) && !isNameDefault(field, value);
 });
 for (const { field, role } of visible) {
  const value = answers[field.name];
  const label = `${field.name} (${field.label ?? role})`;
  const set = `{"${field.name}": "<the company's ${role}>"}`;
  const keepsProductName = hasCompanyName && isProductName(field) && own && plain(own) === plain(value);
  if (empty(value)) found.push({ name: field.name, line: `${label} is empty`, set });
  else if (role === 'name' && isNameDefault(field, value) && !keepsProductName)
   found.push({ name: field.name, line: `${label} is ${JSON.stringify(value)}, the seed's own name`, set });
  else if (role === 'time zone' && field.default && plain(field.default) === plain(value))
   found.push({ name: field.name, line: `${label} is the seed's default`, set });
 }
 const { takes, required, requiresAny, content, nameAssumed } = await firstRunTakes(root);
 const seedNames = [own, manifest?.title].filter(Boolean).map(plain);
 // Older setup runs did not record whether the saved name was assumed.
 const seedNameUsed = (key, value) => key === 'name' && (nameAssumed ?? seedNames.includes(plain(value)));
 for (const keys of [...required.map(key => [key]), ...requiresAny]) {
  if (keys.some(key => {
   const value = Object.hasOwn(content, key) ? content[key] : undefined;
   return !empty(value) && !seedNameUsed(key, value);
  })) continue;
  const [key] = keys;
  const labels = keys.map(k => takes[k]?.label ? `company.${k} (${takes[k].label})` : `company.${k}`);
  const line = keys.length === 1 ? `Missing ${labels[0]} in src/first-run.json`
   : `src/first-run.json requires at least one of ${labels.join(', ')}`;
  found.push({ name: key, firstRunKeys: keys, line, set: `{"company": {${JSON.stringify(key)}: ...}}` });
 }
 return found;
}

// The answers rer setup holds for this checkout, merged as setup merges them.
export async function heldAnswers(project, seed) {
 const { savedSetupAnswers } = await import('./setup-answers.mjs');
 const defaults = Object.fromEntries(seed.manifest.fields.filter(field => field.kind !== 'secret' && field.default !== undefined).map(field => [field.name, field.default]));
 return { ...defaults, ...await project.adapter.input?.defaults?.(project.root) ?? {}, ...await savedSetupAnswers(project, seed.model) ?? {} };
}

export function seedDefaultsMessage(found, again, warning = false) {
 const setup = `${rerInvocation()} setup --answers FILE --non-interactive`;
 const heading = warning ? 'Set these company answers before a first production deploy.' : 'Production needs these company set-up answers.';
 return [heading,
  ...found.map(item => `- ${item.line}: set it with ${setup}, FILE holding ${item.set}`),
  `Answer them in one owner-only JSON file (chmod 600 FILE), run that setup, then deploy again: ${again}`,
  `To deploy the seed's defaults on purpose, add --allow-seed-defaults.${warning ? '' : ' Nothing was built or uploaded.'}`].join('\n');
}

export async function refuseSeedDefaults(project, options, out, provider) {
 if ((options.environment ?? 'production') !== 'production' || options.allowSeedDefaults || !project.setupSeed) return;
 const { deployAgain } = await import('./deploy-inputs.mjs');
 const answers = await heldAnswers(project, project.setupSeed);
 const found = await seedDefaults(project.root, project.setupSeed.manifest, answers, name => project.setupSeed.model.fieldVisible(name, answers));
 if (!found.length) return;
 const names = found.flatMap(item => item.firstRunKeys ?? item.name);
 const warn = message => options.json ? out.event('warning', { code: 'seed_defaults', names, message }) : out.progress(`${message}\n`);
 if (!options.dryRun && await (await import('./deploy-command.mjs')).hasProductionDeployment(project, provider)) {
  warn(`Redeploying the existing production Worker with seed defaults in ${names.join(', ')}.`);
  return;
 }
 const warning = options.dryRun && !found.some(item => item.firstRunKeys);
 const message = seedDefaultsMessage(found, deployAgain(warning ? { ...options, dryRun: false } : options), warning);
 if (!warning) throw new RerError('seed_defaults', message, 4, { seedDefaults: names });
 warn(message);
}

// Wrangler (and the Cloudflare Vite plugin through it) reads .dev.vars and .env
// into the Worker's env, so RER_DEMO there would turn rer dev into the demo.
export async function refuseDemoSetting(root) {
 for (const file of ['.dev.vars', '.env']) {
  let text;
  try { text = await readFile(join(root, file), 'utf8'); } catch (error) { if (['ENOENT', 'EISDIR'].includes(error.code)) continue; throw error; }
  if (/^\s*(?:export\s+)?RER_DEMO\s*=/m.test(text)) {
   const { refuse } = await import('./errors.mjs');
   throw refuse(`${file} sets RER_DEMO, which makes ${rerInvocation()} dev the seed's demo with the owner's fences lifted. Remove that line to run the real install, or run ${rerInvocation()} dev --demo for the demo.`);
  }
 }
}
