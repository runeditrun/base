import { withDefaults } from './company.mjs';
import { companyLines, writeCompany } from './company-files.mjs';

// rer setup's company step: fill defaults, write src/branding.json and the seed's
// src/first-run.json, and keep the lines setup prints when it finishes.
export async function applyCompany(project, input, store) {
 const { given, fieldApplied, fieldNotTaken = [] } = project.company;
 const seedName = [input?.APP_NAME, project.setupManifest?.title].find(value => typeof value === 'string' && value.trim());
 const { company, assumed } = withDefaults(given);
 await store.step('Saving the company\'s details');
 const brandingName = given.name && !input?.APP_NAME ? given.name : undefined;
 const summary = await writeCompany(project.root, company, assumed, { seedName, brandingName });
 summary.notTaken.push(...fieldNotTaken);
 return { ...summary, lines: { text: companyLines(summary, fieldApplied), applied: [...fieldApplied, ...summary.applied] } };
}
