import { companyFiles, brandingPath, firstRunPath } from './company-files.mjs';
import { companyFileInputs } from './company-setup.mjs';
import { withDefaults } from './company.mjs';
import { readSetupAnswerFile, invalidAnswerNames, setupAnswerNames } from './setup-answer-file.mjs';
import { firstRunTakes, heldAnswers } from './seed-defaults.mjs';
import { contained } from './project.mjs';
import { invalid, refuse } from './errors.mjs';
import { mailbox, validOwnerName } from './parse.mjs';
import { shared } from './shared.mjs';
import { postalAddressLine } from './setup-postal-address.mjs';

// The owner's own hosting account is never an answer to a tool's form, and the newsletter's
// postal address comes only from the company's own address (company.address).
export const withheldAnswer = name => /^(?:CLOUDFLARE_|CF_|MAIL_PHYSICAL_ADDRESS$)/i.test(name);
// What the form asks for (rer clone prints it): every declared field except the secrets rer makes and keeps itself.
const asked = field => field?.kind !== 'secret' || !field.generate && field.input !== 'managed';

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
 const declared = new Map(seed.manifest.fields.map(field => [field.name, field]));
 const refused = Object.keys(answers).filter(key => withheldAnswer(key) || !asked(declared.get(key)));
 if (refused.length) throw invalid(`rer deploy does not take these from the answers file: ${refused.join(', ')}. Leave them out: rer makes and keeps the tool's own secrets, the newsletter's postal address is company.address, and your hosting account's settings go in --env-file.`);
 // One file serves setup and deploy. The mail choice that keeps mail on this computer says nothing about the hosted app.
 const { localOperatorMailProvider } = await shared('operator-settings.mjs');
 const localMail = answers.MAIL_PROVIDER === localOperatorMailProvider;
 if (localMail) delete answers.MAIL_PROVIDER;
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
 const choices = Object.keys(answers).filter(key => declared.get(key)?.kind === 'select');
 return { answers, email, name, callerEnv, inside, accepted, files, brandName, postalAddress, company: company?.given, localMail, choices };
}

// The answers to keep out of output. A choice from the form's own list is public, as in settingKinds.
export function answerValues(input) {
 const collect = value => value && typeof value === 'object' ? Object.values(value).flatMap(collect) : typeof value === 'string' && value ? [value] : [];
 return collect([Object.entries(input.answers).filter(([key]) => !input.choices.includes(key)).map(([, value]) => value), input.company, input.postalAddress]);
}
