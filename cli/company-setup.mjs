import { withDefaults } from './company.mjs';
import { companyLines, writeCompany } from './company-files.mjs';

// rer setup's company step: fill defaults, write src/branding.json and the seed's
// src/first-run.json, and keep the lines setup prints when it finishes.
export async function applyCompany(project, input, store) {
 const { given, fieldApplied } = project.company;
 const seedName = [input?.APP_NAME, project.setupManifest?.title].find(value => typeof value === 'string' && value.trim());
 const { company, assumed } = withDefaults({ ...given, ...(given.name ? {} : seedName ? { name: seedName } : {}) });
 if (!given.name && seedName) assumed.unshift(`name ${JSON.stringify(seedName)} (the seed's own; no company name given)`);
 await store.step('Saving the company\'s details');
 const summary = await writeCompany(project.root, company, assumed);
 return { ...summary, lines: { text: companyLines(summary, fieldApplied), applied: [...fieldApplied, ...summary.applied] } };
}
