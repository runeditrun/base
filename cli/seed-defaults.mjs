import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rerInvocation, shared } from './shared.mjs';

// The company set-up answers a seed declares, and which of them still hold the
// seed's own default. A production deploy refuses while any does (rer deploy
// --allow-seed-defaults passes), and rer clone marks them among the set-up
// questions. Declared means:
// - a public setup field Base's Business-field table maps to the company's name
//   (APP_NAME, BUSINESS_NAME, ...) or time zone (WORKSPACE_TIMEZONE, TIMEZONE, ...):
//   a name left empty or equal to the seed's own name, a zone left empty;
// - a key src/first-run.json takes (offers, people, hours, open, ...): its content
//   left empty or equal to the default the seed declares for it.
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
export const firstRunTakes = async root => {
 const firstRun = await readJson(join(root, 'src/first-run.json'));
 const takes = firstRun?.takes && typeof firstRun.takes === 'object' && !Array.isArray(firstRun.takes) ? firstRun.takes : {};
 return { takes, content: firstRun?.content && typeof firstRun.content === 'object' ? firstRun.content : {} };
};
export const seedName = async root => (await readJson(join(root, 'seed.json')))?.name;

const empty = value => value === undefined || value === null || (typeof value === 'string' && !value.trim())
 || (Array.isArray(value) && !value.length) || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = value => String(value ?? '').trim().toLowerCase();

// Each declared company answer that still holds the seed's default, with the
// answers-file line that sets it. `answers` are the setup answers this checkout
// holds (declared defaults, then its committed brand, then saved setup answers).
export async function seedDefaults(root, manifest, answers, active = () => true) {
 const own = await seedName(root), found = [], company = await companyFields(manifest?.fields ?? []);
 for (const { field, role } of company) {
  if (!active(field.name)) continue;
  const value = answers[field.name];
  const label = `${field.name} (${field.label ?? role})`;
  if (empty(value)) found.push({ name: field.name, line: `${label} is empty`, set: `{"${field.name}": "<the company's ${role}>"}` });
  else if (role === 'name' && [own, field.default].some(name => name && plain(name) === plain(value)))
   found.push({ name: field.name, line: `${label} is ${JSON.stringify(value)}, the seed's own name`, set: `{"${field.name}": "<the company's name>"}` });
 }
 const { takes, content } = await firstRunTakes(root);
 for (const [key, declared] of Object.entries(takes)) {
  const label = `${declared?.label ?? key} (${key} in src/first-run.json)`;
  if (empty(content[key])) found.push({ name: key, line: `${label} is empty`, set: `{"company": {"${key}": ...}}` });
  else if (declared?.default !== undefined && same(content[key], declared.default)) found.push({ name: key, line: `${label} is the seed's default`, set: `{"company": {"${key}": ...}}` });
 }
 // With no name field to check, setup names the first content after the seed when no company name was given.
 if (!company.some(item => item.role === 'name') && Object.keys(takes).length && own && plain(content.name) === plain(own))
  found.push({ name: 'name', line: `the company name (name in src/first-run.json) is ${JSON.stringify(content.name)}, the seed's own name`, set: '{"company": {"name": "<the company\'s name>"}}' });
 return found;
}

// The answers rer setup holds for this checkout, merged as setup merges them.
export async function heldAnswers(project, seed) {
 const { savedSetupAnswers } = await import('./setup-answers.mjs');
 const defaults = Object.fromEntries(seed.manifest.fields.filter(field => field.kind !== 'secret' && field.default !== undefined).map(field => [field.name, field.default]));
 return { ...defaults, ...await project.adapter.input?.defaults?.(project.root) ?? {}, ...await savedSetupAnswers(project, seed.model) ?? {} };
}

export function seedDefaultsMessage(found, again) {
 const setup = `${rerInvocation()} setup --answers FILE --non-interactive`;
 return [`A production deploy would show customers the seed's own defaults. These company set-up answers still hold them:`,
  ...found.map(item => `- ${item.line}: set it with ${setup}, FILE holding ${item.set}`),
  `Answer them in one owner-only JSON file (chmod 600 FILE), run that setup, then deploy again: ${again}`,
  `To deploy the seed's defaults on purpose, add --allow-seed-defaults. Nothing was built or uploaded.`].join('\n');
}

// rer deploy to production: refused while a declared company answer holds the
// seed's default. A dry run reports the same lines and goes on.
export async function refuseSeedDefaults(project, options, out) {
 if ((options.environment ?? 'production') !== 'production' || options.allowSeedDefaults || !project.setupSeed) return;
 const { deployAgain } = await import('./deploy-inputs.mjs');
 const answers = await heldAnswers(project, project.setupSeed);
 const found = await seedDefaults(project.root, project.setupSeed.manifest, answers, name => project.setupSeed.model.fieldVisible(name, answers));
 if (!found.length) return;
 const message = seedDefaultsMessage(found, deployAgain({ ...options, dryRun: false }));
 if (!options.dryRun) { const { RerError } = await import('./errors.mjs'); throw new RerError('seed_defaults', message, 4, { seedDefaults: found.map(item => item.name) }); }
 const notice = message.replace(/^A production deploy would show/, 'Without --dry-run this production deploy is refused: it would show').replace(/ Nothing was built or uploaded\.$/, '');
 if (options.json) out.event('warning', { code: 'seed_defaults', names: found.map(item => item.name), message: notice }); else out.progress(`${notice}\n`);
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
