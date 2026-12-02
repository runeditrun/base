import { companyFiles, brandingPath, firstRunPath } from './company-files.mjs';
import { companyFileInputs } from './company-setup.mjs';
import { withDefaults } from './company.mjs';
import { readSetupAnswerFile, invalidAnswerNames, setupAnswerNames } from './setup-answer-file.mjs';
import { firstRunTakes, heldAnswers } from './seed-defaults.mjs';
import { contained } from './project.mjs';
import { invalid, refuse } from './errors.mjs';
import { mailbox, validOwnerName } from './parse.mjs';
import { MAIL_INPUTS } from '../modules/deploy-kit/mail-inputs.mjs';
import { postalAddressLine } from './setup-postal-address.mjs';

export const deploymentOnlyAnswer = name => /^(?:CLOUDFLARE_|CF_|MAIL_|TEXT_RELAY_URL$)/i.test(name) || MAIL_INPUTS.includes(name);

export function checkAnswerConflict(key, answer, explicit, normalize = value => value, source = 'the caller environment or --env-file') {
 if (explicit !== undefined && normalize(explicit) !== normalize(answer))
  throw invalid(`Answer field ${key} conflicts with ${source}. Supply one consistent value before deploy.`);
}

export async function readDeployAnswers(project, options, callerEnv) {
 const seed = project.setupSeed;
 if (!seed) throw refuse('--answers requires a first-party app with a setup manifest.');
 await contained(project.root, firstRunPath, { optional: true });
 const { takes } = await firstRunTakes(project.root);
 const { answers, company, inside, accepted, unknown } = await readSetupAnswerFile(project, seed, options.answers, { takes });
 if (unknown.length) throw invalid(`Unknown answer fields: ${unknown.join(', ')}. Use rer-setup.json field names or --env-file for deployment settings.`);
 const deploymentOnly = Object.keys(answers).filter(key => deploymentOnlyAnswer(key) || seed.model.fields[key]?.type === 'password');
 if (deploymentOnly.length) throw invalid(`Deployment settings in answers file: ${deploymentOnly.join(', ')}. Supply deployment settings through --env-file and let rer manage generated secrets.`);
 const { email, name } = setupAnswerNames(project);
 if (Object.hasOwn(answers, email)) {
  if (!mailbox(answers[email])) throw invalid('Provide a valid plain owner mailbox.');
  answers[email] = answers[email].toLowerCase();
 }
 if (Object.hasOwn(answers, name)) {
  if (!validOwnerName(answers[name])) throw invalid('Provide a valid owner name.');
  if (options.ownerName !== undefined && options.ownerName !== answers[name]) throw invalid('--owner-name conflicts with the answers file. Choose one consistent answer before deploy.');
 }
 const postalAddress = company?.given.address && postalAddressLine(company.given.address);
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
   ...await companyFileInputs(project, company?.given, effective),
   ...(answers.APP_NAME ? { brandingName: answers.APP_NAME, forceBrandingName: true } : {}),
   primaryColor: answers.PRIMARY_COLOR,
  }));
 }
 return { answers, email, name, callerEnv, inside, accepted, files, brandName, postalAddress, company: company?.given };
}

export function answerValues(input) {
 const collect = value => value && typeof value === 'object' ? Object.values(value).flatMap(collect) : typeof value === 'string' && value ? [value] : [];
 return collect([input.answers, input.company, input.postalAddress]);
}
