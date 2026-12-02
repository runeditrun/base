import { companyFiles, brandingPath, firstRunPath } from './company-files.mjs';
import { companyFileInputs } from './company-setup.mjs';
import { withDefaults } from './company.mjs';
import { readSetupAnswerFile, invalidAnswerNames, setupAnswerNames } from './setup-answer-file.mjs';
import { firstRunTakes, heldAnswers } from './seed-defaults.mjs';
import { contained } from './project.mjs';
import { invalid, refuse } from './errors.mjs';
import { mailbox, validOwnerName } from './parse.mjs';

export async function readDeployAnswers(project, options) {
 const seed = project.setupSeed;
 if (!seed) throw refuse('--answers requires a first-party app with a setup manifest.');
 await contained(project.root, firstRunPath, { optional: true });
 const { takes } = await firstRunTakes(project.root);
 const { answers, company, inside, accepted, unknown } = await readSetupAnswerFile(project, seed, options.answers, { takes });
 if (unknown.length) throw invalid(`Unknown answer fields: ${unknown.join(', ')}. Use rer-setup.json field names or --env-file for deployment settings.`);
 const { email, name } = setupAnswerNames(project);
 if (Object.hasOwn(answers, email)) {
  if (!mailbox(answers[email])) throw invalid('Provide a valid plain owner mailbox.');
  answers[email] = answers[email].toLowerCase();
 }
 if (Object.hasOwn(answers, name)) {
  if (!validOwnerName(answers[name])) throw invalid('Provide a valid owner name.');
  if (options.ownerName !== undefined && options.ownerName !== answers[name]) throw invalid('--owner-name conflicts with the answers file. Choose one consistent answer before deploy.');
 }
 const effective = { ...await heldAnswers(project, seed), ...answers };
 const missing = seed.model.setupModel(effective).missing.filter(key => Object.hasOwn(answers, key));
 const invalidKeys = [...new Set([...invalidAnswerNames(seed.model, answers), ...missing])];
 if (invalidKeys.length) throw invalid(`Invalid setup answers: ${invalidKeys.join(', ')}. Check the installer's declared types and choices.`);
 const details = company && withDefaults(company.given);
 const brandName = answers.APP_NAME || company?.given.name;
 let files = {};
 if (company || brandName || answers.PRIMARY_COLOR) {
  await contained(project.root, brandingPath, { optional: true });
  ({ files } = await companyFiles(project.root, details?.company, details?.assumed ?? [], {
   ...companyFileInputs(project, company?.given, effective), brandingName: brandName, primaryColor: answers.PRIMARY_COLOR,
  }));
 }
 return { answers, email, inside, accepted, files, brandName, company: company?.given };
}

export function answerValues(input) {
 const collect = value => value && typeof value === 'object' ? Object.values(value).flatMap(collect) : typeof value === 'string' && value ? [value] : [];
 return collect([input.answers, input.company]);
}
