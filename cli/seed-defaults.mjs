import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { firstRunPath } from './company-files.mjs';
import { rerInvocation, shared } from './shared.mjs';
import { invalid, RerError } from './errors.mjs';
import { readDeployEnvFiles } from '../modules/deploy-kit/env-file.mjs';

// The company setup requirements a seed declares. Production deploy checks
// them, and rer clone marks them among the setup questions. They cover:
// - a public setup field Base's Business-field table maps to the company's name
//   (APP_NAME, BUSINESS_NAME, ...) or time zone (WORKSPACE_TIMEZONE, TIMEZONE, ...):
//   empty or default names and zones. A separate company name lets an
//   installation keep the seed's own APP_NAME;
// - a required key src/first-run.json takes when company content has been
//   supplied: its content left empty, or every member of a requiresAny group left empty.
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

export const firstRunTakes = async (root, staged) => {
 const firstRun = staged === undefined ? await readJson(join(root, firstRunPath)) : JSON.parse(staged);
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
 const hasContent = Boolean(firstRun?.content && typeof firstRun.content === 'object' && !Array.isArray(firstRun.content));
 return { takes, required, requiresAny, nameAssumed, hasContent, content: hasContent ? firstRun.content : {} };
};
export const seedName = async root => (await readJson(join(root, 'seed.json')))?.name;

const empty = value => value === undefined || value === null || (typeof value === 'string' && !value.trim())
 || (Array.isArray(value) && !value.length) || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length);
const plain = value => String(value ?? '').trim().toLowerCase();

// Each company requirement that setup has yet to satisfy, with the
// answers-file line that sets it. `answers` are the setup answers this checkout
// holds (declared defaults, then its committed brand, then saved setup answers).
export async function seedDefaults(root, manifest, answers, active = () => true, staged) {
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
   found.push({ name: field.name, line: `${label} is the seed's own name`, set });
  else if (role === 'time zone' && field.default && plain(field.default) === plain(value))
   found.push({ name: field.name, line: `${label} is the seed's default`, set });
 }
 const { takes, required, requiresAny, content, nameAssumed, hasContent } = await firstRunTakes(root, staged);
 if (!hasContent) return found;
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

function seedDefaultsMessage(found, again, warning) {
 const setup = `${rerInvocation()} setup --answers FILE --non-interactive`;
 const heading = warning ? 'These company setup fields still use the seed defaults:' : 'Production needs these company set-up answers:';
 return [heading,
  ...found.map(item => item.input ? `- ${item.line}: set a company name in ${item.input}`
   : `- ${item.line}: set it with ${setup}, FILE holding ${item.set}`),
  ...(warning ? ['Add --allow-seed-defaults to suppress this notice.'] : [
   `Answer them in an owner-only JSON file (chmod 600 FILE) and run ${again}.`,
   `To deploy the seed's defaults on purpose, add --allow-seed-defaults. Nothing was built or uploaded.`])].join('\n');
}

// The company fields this deploy itself sends from the environment and --env-file, read as deploy reads them
// (deploy-inputs.mjs): a field the declaration binds as a secret, by its environment name; and under a seed's own
// deploy hook, which builds and uploads from that environment, any field by its own name. Under rer's controller a
// declared var is uploaded as declared, so the environment does not set it.
async function deployedAnswers(project, options) {
 const { adapter, root } = project;
 if (typeof adapter?.deploy !== 'function') return {};
 const env = { ...process.env };
 // A --env-file that does not read is refused, with its own reason, by the deploy that follows.
 if (options.envFile) Object.assign(env, await readDeployEnvFiles(root, options.envFiles ?? [options.envFile], adapter.localOnlyKeys ?? []).catch(() => ({})));
 const { declarationFor } = await import('./deploy-command.mjs');
 const secrets = (await declarationFor(root, adapter, options)).value.secrets;
 const hook = !adapter.deploy.managesHostedOwner;
 return Object.fromEntries((await companyFields(project.setupSeed.manifest.fields)).flatMap(({ field }) => {
  const key = (Array.isArray(secrets) ? secrets : []).find(item => item?.binding === field.name)?.environment ?? (hook ? field.name : undefined);
  return key && typeof env[key] === 'string' && env[key].trim() ? [[field.name, env[key]]] : [];
 }));
}

export async function refuseSeedDefaults(project, options, out, { brand, answerInput, signal, redact }) {
 if ((options.environment ?? 'production') !== 'production' || options.allowSeedDefaults || !project.setupSeed) return;
 const { deployAgain } = await import('./deploy-inputs.mjs');
 const answers = { ...await heldAnswers(project, project.setupSeed), ...await deployedAnswers(project, options), ...answerInput?.answers };
 const input = `${options.envFile}.brand.json`;
 const display = brand ? (await companyFields(project.setupSeed.manifest.fields)).filter(({ role }) => role === 'name').map(({ field }) => field.name) : [];
 for (const name of display) answers[name] = brand.name;
 const found = await seedDefaults(project.root, project.setupSeed.manifest, answers, name => project.setupSeed.model.fieldVisible(name, answers), answerInput?.files[firstRunPath]);
 if (brand) {
  const own = await seedName(project.root) ?? project.setupSeed.manifest.title;
  for (const answer of found) if (!answer.firstRunKeys && display.includes(answer.name)) answer.input = input;
  if (plain(brand.name) === plain(own) && !found.some(answer => answer.input))
   found.push({ name: 'name', input, line: `${JSON.stringify(brand.name)} is the seed's own name` });
 }
 if (!found.length) return;
 const warning = !found.some(item => item.firstRunKeys);
 const names = found.flatMap(item => item.firstRunKeys ?? item.name);
 const warn = message => options.json ? out.event('warning', { code: 'seed_defaults', names, message }) : out.progress(`${message}\n`);
 if (!warning && !options.dryRun && await (await import('./deploy-command.mjs')).hasProductionDeployment(project, { signal, redact })) {
  warn(`Redeploying the existing production Worker with seed defaults in ${names.join(', ')}.`);
  return;
 }
 const message = seedDefaultsMessage(found, deployAgain({ ...options, answers: options.answers ?? 'FILE' }), warning);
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
