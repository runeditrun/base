import { invalid } from './errors.mjs';
import { declaredSettings } from './deploy-settings.mjs';
import { postalAddressInputs } from './deploy-owner-answers.mjs';

// A company address may span lines, while installer settings occupy one line.
export function postalAddressLine(address) {
 if (address.includes('\0')) throw invalid('company.address must not contain a null character.');
 return address.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean).join(', ');
}

export async function preparePostalAddresses(project, { answers, supplied, vars, installerAnswers }) {
 if (!project.setupManifest.fields.some(field => field.prefill === 'company-address')) return;
 const { declaration } = await declaredSettings(project);
 const company = project.company;
 for (const { binding, environment } of postalAddressInputs(declaration, project.setupManifest)) {
  const explicit = Object.hasOwn(supplied, binding);
  // Deploy reads saved setup answers before the settings of older checkouts.
  const saved = installerAnswers?.[binding]?.trim();
  const held = typeof vars[binding] === 'string' && vars[binding].trim();
  if (explicit || held || saved || process.env[environment]?.trim()) {
   if (!explicit && !saved && held) answers[binding] = vars[binding];
   if (company?.given.address) {
    company.fieldNotTaken.push(`address for ${environment} (${explicit ? 'explicit setup answer' : 'existing deploy input'})`);
   }
   continue;
  }
  if (!company?.given.address) continue;
  answers[binding] = postalAddressLine(company.given.address);
  company.fieldApplied.push(`address (hosted input ${environment})`);
 }
}
