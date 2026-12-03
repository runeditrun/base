import { withDefaults } from './company.mjs';
import { companyLines, writeCompany } from './company-files.mjs';
import { companyFields, seedName as readSeedName } from './seed-defaults.mjs';

// rer setup's company step: fill defaults, write src/branding.json and the seed's
// src/first-run.json, and keep the lines setup prints when it finishes.
export async function companyFileInputs(project, given, input) {
 const nameFields = (await companyFields(project.setupManifest?.fields ?? [])).filter(({ role }) => role === 'name').map(({ field }) => field.name);
 const declaredName = nameFields.map(name => input?.[name]).find(value => typeof value === 'string' && value.trim());
 const seedNames = [await readSeedName(project.root), project.setupManifest?.title].filter(value => typeof value === 'string' && value.trim());
 const seedName = [declaredName, ...seedNames].find(value => typeof value === 'string' && value.trim());
 return { seedName, seedNames, brandingName: given?.name && !nameFields.length ? given.name : undefined };
}

export async function applyCompany(project, input, store) {
 const { given, fieldApplied, fieldNotTaken = [] } = project.company;
 const { company, assumed } = withDefaults(given);
 await store.step('Saving the company\'s details');
 const summary = await writeCompany(project.root, company, assumed, await companyFileInputs(project, given, input));
 summary.notTaken.push(...fieldNotTaken);
 return { ...summary, lines: { text: companyLines(summary, fieldApplied), applied: [...fieldApplied, ...summary.applied] } };
}
