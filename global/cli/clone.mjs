import { rerInvocation } from '../../onboarding/rer-invocation.mjs';
// rer clone <seed-id> [DIR]: the catalogue's latest release of a seed, cloned at
// its tag into a folder outside rer's private ones, its commit checked against the catalogue, and the
// setup fields printed. The catalogue is the one
// runeditrun.com publishes (RER_CATALOGUE_URL overrides it, http(s) or file).
import { execFile } from 'node:child_process';
import { lstat, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runCommand } from './repository.mjs';
import { companyFields, firstRunTakes } from '../../cli/seed-defaults.mjs';
import { RerError } from '../../cli/errors.mjs';
import { privateDotNames } from '../../cli/dot-folder-pin.mjs';

const git = promisify(execFile);
export const catalogueUrl = (env = process.env) => env.RER_CATALOGUE_URL || 'https://runeditrun.com/data/seeds.json';
const usage = () => `Usage: ${rerInvocation()} clone <seed-id> [DIR]`;
class Refusal extends Error { constructor(message, code = 4) { super(message); this.code = code; } }

async function catalogue(url) {
 let text;
 try {
  if (url.startsWith('file:')) text = await readFile(fileURLToPath(url), 'utf8');
  else {
   const response = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { accept: 'application/json' } });
   if (!response.ok) throw Error(`HTTP ${response.status}`);
   text = await response.text();
  }
 } catch (error) { throw new Refusal(`Could not read the seed catalogue at ${url} (${error.message}). Check the connection and run the command again.`, 1); }
 try { const seeds = JSON.parse(text).seeds; if (Array.isArray(seeds)) return seeds; } catch { /* refused below */ }
 throw new Refusal(`The seed catalogue at ${url} is not the seeds list rer reads.`, 1);
}

// The seed's release: the catalogue's pin (repository and tag) and the commit
// its signed provenance records for that tag.
function release(seeds, wanted, url) {
 const key = wanted.toLowerCase(), seed = seeds.find(item => item?.id === key) ?? seeds.find(item => item?.slug === key);
 if (!seed) throw new Refusal(`No seed ${JSON.stringify(wanted)} in the catalogue (${url}). Its seeds: ${seeds.map(item => item?.id).filter(Boolean).join(', ')}.`, 2);
 const pin = seed.releasePin, provenance = seed.releaseProvenance;
 if (!pin?.repository || !pin?.tag) throw new Refusal(`The catalogue lists ${seed.name ?? seed.id} with no published release to clone.`);
 const commit = provenance?.tag === pin.tag && /^[0-9a-f]{40}$/.test(provenance?.revision ?? '') ? provenance.revision : undefined;
 if (!commit) throw new Refusal(`The catalogue records no commit for ${seed.name ?? seed.id} ${pin.tag}, so rer cannot check the clone. Nothing was cloned.`);
 return { id: seed.id, name: seed.name ?? seed.id, version: seed.version, folder: seed.slug ?? seed.id, repository: pin.repository, tag: pin.tag, commit };
}

// rer's own dot folders (.rer, .seed) are private: its dev server denies them by name and an older runtime cannot
// serve a checkout inside one. Any other dot folder (a company's .orchestrator) is an ordinary place for a clone.
function dotFolder(root) {
 const parts = root.split(sep), index = parts.findIndex(part => privateDotNames.includes(part.toLowerCase()));
 if (index < 0) return undefined;
 return { folder: parts[index], plain: join(parts.slice(0, index).join(sep) || sep, basename(root)) };
}

const shown = (root, cwd) => { const path = relative(cwd, root); return !path ? '.' : path.startsWith('..') ? root : `./${path}`; };
const quote = value => JSON.stringify(value);

// The setup fields the seed declares, excluding generated and managed secrets.
export async function setupQuestions(root) {
 let manifest;
 try { manifest = JSON.parse(await readFile(join(root, 'rer-setup.json'), 'utf8')); } catch { return ['This seed declares no setup fields in rer-setup.json.']; }
 const fields = (manifest.fields ?? []).filter(field => field?.name && !(field.kind === 'secret' && (field.generate || field.input === 'managed')));
 const company = new Map((await companyFields(manifest.fields ?? [])).map(({ field, role }) => [field.name, role]));
 const when = condition => condition?.field ? `only when ${condition.field} ${condition.nonEmpty ? 'is set' : `is ${quote(condition.equals)}`}` : undefined;
 const lines = fields.map(field => {
  const facts = [field.kind ?? 'text'];
  if (field.options?.length) facts[0] += `: ${field.options.map(option => quote(option.value)).join(' | ')}`;
  // Presentations that make a field required, grouped by the field they read: required when MAIL_PROVIDER is "rer" or "resend".
  const requiredWhen = Object.entries(Object.groupBy((field.presentations ?? []).filter(item => item.required && item.when?.field), item => item.when.field))
   .map(([name, items]) => `${name} is ${items.map(item => item.when.nonEmpty ? 'set' : quote(item.when.equals)).join(' or ')}`);
  facts.push(field.required ? 'required' : requiredWhen.length ? `required when ${requiredWhen.join(', or ')}` : 'optional');
  if (field.when) facts.push(when(field.when));
  if (field.default !== undefined && field.default !== '') facts.push(`default ${quote(field.default)}`);
  if (company.has(field.name)) facts.push(`company ${company.get(field.name)}`);
  if (field.name === 'MAIL_PHYSICAL_ADDRESS') facts.push('for rer deploy, give company.address instead');
  return `  ${field.name}  ${field.label ?? field.name} (${facts.join('; ')})`;
 });
 const { takes, required, requiresAny } = await firstRunTakes(root);
 const alternatives = new Set(requiresAny.flat());
 const first = Object.entries(takes).map(([key, item]) => {
  const facts = [];
  if (item?.default !== undefined) facts.push('the seed has a default');
  if (alternatives.has(key)) facts.push('one of the alternatives below');
  if (required.includes(key)) facts.push('required for production');
  if (!facts.length) facts.push('optional');
  return `  company.${key}  ${item?.label ?? key} (${facts.join(', ')})`;
 });
 const groups = requiresAny.map(group => `  For production, give at least one of ${group.map(key => `company.${key}`).join(', ')} unless the seed provides one by default.`);
 return [`Setup fields for ${rerInvocation()} setup (override defaults by name in a private JSON file):`, ...lines,
  ...(first.length ? [`The company's first content this seed takes (src/first-run.json), under "company" in the same file:`, ...first, ...groups] : [])];
}

async function emptyOrMissing(root) {
 let info;
 try { info = await lstat(root); } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
 return info.isDirectory() && !(await readdir(root)).length;
}

export async function cloneCommand(args, { env = process.env, cwd = process.cwd(), write = text => process.stdout.write(text) } = {}) {
 const positional = args.filter(arg => !arg.startsWith('-'));
 const help = `${usage()}\nClones the catalogue's latest release of a seed at its tag into ./<seed> (or DIR), never under rer's private .rer or .seed folders,\nchecks its commit against the catalogue and prints the fields ${rerInvocation()} setup accepts.\n`;
 if (args.includes('--help') || args.includes('-h')) { write(help); return 0; }
 if (args.some(arg => arg.startsWith('-')) || !positional.length || positional.length > 2) { process.stderr.write(help); return 2; }
 try {
  const url = catalogueUrl(env), seed = release(await catalogue(url), positional[0], url);
  const root = resolve(cwd, positional[1] ?? seed.folder);
  const dot = dotFolder(root);
  if (dot) throw new Refusal(`${shown(root, cwd)} is under rer's private folder ${dot.folder}, where a seed's dev server can refuse its own source; clone outside it: ${rerInvocation()} clone ${seed.id} ${shown(dot.plain, cwd)}`, 2);
  if (!await emptyOrMissing(root)) throw new Refusal(`${shown(root, cwd)} is not an empty folder. Name another: ${rerInvocation()} clone ${seed.id} DIR`);
  const created = !await lstat(root).catch(() => undefined);
  // Every commit and tag arrives; file contents only for the release's checkout.
  let code = await runCommand('git', ['clone', '--quiet', '--no-checkout', '--filter=blob:none', '--', seed.repository, root]);
  if (code === 0) code = await runCommand('git', ['-C', root, '-c', 'advice.detachedHead=false', 'checkout', '--quiet', `refs/tags/${seed.tag}`]);
  if (code !== 0) {
   if (created) await rm(root, { recursive: true, force: true });
   throw new Refusal(`git could not clone ${seed.repository} at ${seed.tag} (exit ${code}). Check the connection and access, then run the command again.`, 1);
  }
  const head = (await git('git', ['-C', root, 'rev-parse', 'HEAD'])).stdout.trim();
  const tagged = (await git('git', ['-C', root, 'rev-parse', `refs/tags/${seed.tag}^{commit}`])).stdout.trim();
  const discardClone = async () => {
   await rm(root, { recursive: true, force: true });
   if (!created) await mkdir(root);
  };
  if (head !== seed.commit || tagged !== seed.commit) {
   await discardClone();
   throw new Refusal(`${seed.repository} tag ${seed.tag} is commit ${tagged.slice(0, 12)}, but the catalogue records ${seed.commit.slice(0, 12)} for it, so rer removed the clone. Tell Run Edit Run; do not use that tag.`);
  }
  let questions;
  try { questions = await setupQuestions(root); }
  catch (error) { await discardClone(); throw error; }
  const folder = shown(root, cwd);
  write([`Cloned ${seed.name} ${seed.version} into ${folder}: ${seed.repository} at ${seed.tag}, commit ${seed.commit} (matches the catalogue).`,
   `The checkout sits on that release's commit with no branch: start your changes with git switch -c BRANCH.`,
   ...questions,
   `Next: cd ${folder} && ${rerInvocation()} setup (add --answers FILE for company values from a mode-0600 file), then ${rerInvocation()} dev.`].join('\n') + '\n');
  return 0;
 } catch (error) {
  process.stderr.write(`${rerInvocation()} clone: ${error.message}\n`);
  return error instanceof Refusal ? error.code : error instanceof RerError ? error.exitCode : 1;
 }
}
