import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { contact, sharedKeys } from './company.mjs';

// Where setup writes the company for the app to read. Both are tracked files:
// rer setup commits them after it succeeds (setup-commit.mjs), so rer deploy
// publishes them.
// - src/branding.json (every foundation seed): the shared keys beside the name and
//   colour setup already saves: timeZone, locale, currency and contact, plus name
//   from company.name when the seed declares no name field and the file has none
//   or still holds the seed's own name.
// - src/first-run.json (a seed with a first-run hook commits it): what the seed
//   takes, with its defaults, and what it opens:
//     { "opens": "online booking at /book",
//       "takes": { "offers": { "label": "services", "default": [...] }, ... } }
//   Setup adds "content": the company's values for those keys (each default it
//   used is stated), plus the shared keys. The seed's Worker applies "content"
//   once through @runeditrun/rer/modules/first-run, and the owner's later edits win.
export const brandingPath = 'src/branding.json';
export const firstRunPath = 'src/first-run.json';

const readJson = async path => {
 let text;
 try { text = await readFile(path, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
 try { return { value: JSON.parse(text), text }; } catch { throw Error(`${path} is not valid JSON; restore it from git before setup.`); }
};
const indent = text => text.match(/^\{\r?\n([ \t]+)"/)?.[1] ?? 2;
function stageJson(files, path, before, value) {
 const text = JSON.stringify(value, null, indent(before.text)) + (before.text.endsWith('\n') ? '\n' : '');
 if (text !== before.text) files[path] = text;
}
const plural = (count, label) => `${count} ${count === 1 ? label.replace(/s$/, '') : label}`;
// "2 services (First visit, Follow-up)", "weekly hours mon 09:00-17:00, tue closed", "about \"...\"".
const names = list => list.slice(0, 4).map(item => item?.name ?? JSON.stringify(item)).join(', ') + (list.length > 4 ? ', ...' : '');
const ranges = value => (Array.isArray(value) ? value : [value]).filter(Boolean).join(' and ') || 'closed';
const describe = (value, label) => Array.isArray(value) ? `${plural(value.length, label)}${value.length ? ` (${names(value)})` : ''}`
 : value && typeof value === 'object' ? `${label} ${Object.entries(value).map(([key, item]) => `${key} ${typeof item === 'object' && !Array.isArray(item) ? JSON.stringify(item) : ranges(item)}`).join(', ')}`
 : `${label} ${JSON.stringify(value)}`;

const plain = value => String(value ?? '').trim().toLowerCase();
const canSetBrandingName = (current, seedNames) => {
 const existing = plain(current);
 return !existing || seedNames.some(name => plain(name) === existing);
};

// Render the same files for local setup and deployment. Deploy installs the
// replacements only for its production build, under the existing build lock.
export async function companyFiles(root, company, assumed, { seedName, seedNames = seedName ? [seedName] : [], brandingName, forceBrandingName = false, primaryColor } = {}) {
 const files = {};
 const summary = { files: [], applied: [], assumed: [...assumed], notTaken: [] };
 const branding = await readJson(join(root, brandingPath));
 if (branding?.value && typeof branding.value === 'object' && !Array.isArray(branding.value)) {
  const people = company ? contact(company) : {};
  const nextName = brandingName && (forceBrandingName || canSetBrandingName(branding.value.name, seedNames)) ? brandingName : undefined;
  const next = { ...branding.value, ...(nextName ? { name: nextName } : {}), ...(primaryColor ? { primaryColor } : {}),
   ...(company ? { timeZone: company.timeZone, locale: company.locale, currency: company.currency } : {}),
   ...(Object.keys(people).length ? { contact: people } : {}) };
  stageJson(files, brandingPath, branding, next);
  summary.files.push(brandingPath);
  if (nextName) summary.applied.push(`name ${JSON.stringify(nextName)}`);
  if (company) summary.applied.push(`time zone ${company.timeZone}, locale ${company.locale}, currency ${company.currency}${Object.keys(people).length ? `, contact (${Object.keys(people).join(', ')})` : ''}`);
 }
 if (!company) return { files, summary };
 const firstRun = await readJson(join(root, firstRunPath));
 const takes = firstRun?.value?.takes && typeof firstRun.value.takes === 'object' ? firstRun.value.takes : undefined;
 const nameAssumed = !company.name && Boolean(seedName) && takes?.name?.default === undefined;
 if (nameAssumed) {
  company = { ...company, name: seedName };
  summary.assumed.unshift(`name ${JSON.stringify(seedName)} (the seed's own; no company name given)`);
 }
 const own = Object.keys(company).filter(key => !sharedKeys.includes(key));
 if (takes) {
  const content = Object.fromEntries(sharedKeys.filter(key => company[key] !== undefined).map(key => [key, company[key]]));
  for (const [key, declared] of Object.entries(takes)) {
   const label = declared?.label ?? key;
   if (company[key] !== undefined) { content[key] = company[key]; summary.applied.push(describe(company[key], label)); }
   else if (declared?.default !== undefined) { content[key] = declared.default; summary.assumed.push(`${describe(declared.default, label)} (the seed's default; none given)`); }
  }
  const contentNameAssumed = Object.hasOwn(takes, 'name') && Object.hasOwn(content, 'name') ? nameAssumed : undefined;
  stageJson(files, firstRunPath, firstRun, { ...firstRun.value, content, contentNameAssumed });
  summary.files.push(firstRunPath);
  if (firstRun.value.opens) summary.opens = String(firstRun.value.opens);
  summary.notTaken = own.filter(key => !Object.hasOwn(takes, key));
 } else summary.notTaken = own;
 return { files, summary };
}

export async function writeCompany(root, company, assumed, options) {
 const { files, summary } = await companyFiles(root, company, assumed, options);
 for (const [path, value] of Object.entries(files)) await writeFile(join(root, path), value);
 return summary;
}

// The lines setup prints: what it applied, what it assumed (the agent reports
// these to the owner in one line), and what this seed does not take.
export function companyLines(summary, fieldApplied) {
 const applied = [...fieldApplied, ...summary.applied];
 return [
  `Company applied: ${applied.join('; ') || 'nothing this seed declares'}${summary.files.length ? ` (written to ${summary.files.join(' and ')}; rer deploy publishes them)` : ''}.${summary.opens ? ` The app applies it on its first start and opens ${summary.opens}; the owner's own later edits win.` : ''}`,
  `Company assumed (tell the owner in one line): ${summary.assumed.join('; ') || 'nothing'}.`,
  ...(summary.notTaken.length ? [`Company not taken by this seed: ${summary.notTaken.join(', ')}.`] : []),
 ];
}
