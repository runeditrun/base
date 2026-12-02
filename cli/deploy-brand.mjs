import { lstat, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { invalid } from './errors.mjs';
import { contained } from './project.mjs';
import { configureBranding, publicLogoUrl } from '../modules/operator-auth/branding.mjs';

const fields = new Set(['name', 'primaryColor', 'markColor', 'logoUrl']);
import { brandingPath as brandingFile } from './company-files.mjs';
export { brandingFile };

// An environment's brand travels with its deploy inputs and never enters the
// process environment or the Worker's secrets.
export async function readDeployBrand(root, envFile) {
 if (!envFile) return;
 const path = resolve(root, `${envFile}.brand.json`);
 const fail = reason => { throw invalid(`${path}: ${reason}. Nothing was built or uploaded.`); };
 let text;
 try {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 8192) fail('expected a regular brand JSON file of at most 8 KB');
  text = await readFile(path, 'utf8');
 }
 catch (error) {
  if (error.code === 'ENOENT') return;
  if (error.code === 'invalid_invocation') throw error;
  fail(`could not read the file (${error.code})`);
 }
 let brand;
 try { brand = JSON.parse(text); } catch { fail('expected a JSON object'); }
 if (!brand || Array.isArray(brand) || typeof brand !== 'object' || Object.keys(brand).some(key => !fields.has(key)))
  fail('use name and optional primaryColor, markColor and logoUrl');
 if (typeof brand.name !== 'string') fail('name is required');
 try { brand.name = configureBranding({ productName: brand.name }).productName; }
 catch { fail('name must be a visible name accepted by Base sign-in'); }
 for (const key of ['primaryColor', 'markColor']) {
  if (Object.hasOwn(brand, key) && !(typeof brand[key] === 'string' && /^#[0-9a-f]{6}$/i.test(brand[key])))
   fail(`${key} must be a #rrggbb colour`);
 }
 if (Object.hasOwn(brand, 'logoUrl')) {
  const logo = publicLogoUrl(brand.logoUrl);
  if (!logo) fail('logoUrl must be a public HTTPS URL without credentials');
  brand.logoUrl = logo;
 }
 return Object.freeze(brand);
}

export async function deployBrandFiles(root, brand, staged) {
 if (!brand) return {};
 const path = await contained(root, brandingFile);
 let original;
 try { original = JSON.parse(staged ?? await readFile(path, 'utf8')); }
 catch { throw invalid(`${brandingFile} must be valid JSON to apply a deploy brand. Nothing was built or uploaded.`); }
 if (!original || Array.isArray(original) || typeof original !== 'object')
  throw invalid(`${brandingFile} must hold a JSON object to apply a deploy brand. Nothing was built or uploaded.`);
 const effective = { ...original, ...brand };
 const files = { [brandingFile]: JSON.stringify(effective, null, 2) + '\n' };
 // Some editions also expose a typed installedBrand, used ahead of the JSON
 // name by their shell and sign-in. Preserve any edition-owned description and
 // templates while giving both brand reads the same deploy values.
 const extension = 'src/ext/installation.ts';
 const installation = await readFile(await contained(root, extension, { optional: true }), 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
 });
 const declaration = /^([ \t]*)export const installedBrand:[ \t]*InstalledBrand(?:[ \t]*\|[ \t]*undefined)?[ \t]*=/m;
 if (installation && declaration.test(installation)) {
  const supplied = JSON.stringify({ name: brand.name, ...(brand.primaryColor ? { accent: brand.primaryColor } : {}) });
  const defaults = JSON.stringify({ description: '', accent: effective.primaryColor });
  files[extension] = installation.replace(declaration, '$1const rerSourceInstalledBrand: InstalledBrand | undefined =')
   + `\nexport const installedBrand: InstalledBrand = Object.assign(${defaults}, rerSourceInstalledBrand, ${supplied})\n`;
 }
 return files;
}
