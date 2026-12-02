import { readAnswersFile } from './answers-file.mjs';
import { readCompany, companyFieldAnswers } from './company.mjs';
import { localSettingKeys } from './settings.mjs';
import { invalid } from './errors.mjs';

export const setupAnswerNames = project => ({ name: 'displayName', ...project.adapter.input?.names, email: localSettingKeys(project).email });
export const invalidAnswerNames = (model, answers) => Object.entries(answers)
 .filter(([key, value]) => !Object.hasOwn(model.fields, key) || (value !== '' && value !== undefined && !model.fields[key].valid(value)))
 .map(([key]) => key);

// Read the same private file and expand the same company fields for setup and deploy.
export async function readSetupAnswerFile(project, seed, path, { takes } = {}) {
 const { text, inside } = await readAnswersFile(project.root, path);
 let answers;
 try { answers = JSON.parse(text); } catch { throw invalid('Answers must be a private JSON object using the installer model names.'); }
 if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw invalid('Answers must be a JSON object.');
 const names = Object.keys(answers);
 if (names.some(key => /LINK.*TOKEN|IDENTITY_PRIVATE_KEY/i.test(key))) throw invalid('Link credentials are not setup answers. Use RER_LINK_TOKEN_FILE.');
 let company;
 if (Object.hasOwn(answers, 'company')) {
  const given = readCompany(answers.company, takes);
  delete answers.company;
  const filled = await companyFieldAnswers(given, seed.manifest.fields, answers);
  answers = { ...filled.answers, ...answers };
  company = { given, fieldApplied: filled.applied, fieldNotTaken: [] };
 }
 const { email } = setupAnswerNames(project);
 const unknown = Object.keys(answers).filter(key => key !== email && !Object.hasOwn(seed.model.fields, key));
 for (const key of unknown) delete answers[key];
 const accepted = names.filter(key => key !== 'company' && !unknown.includes(key));
 if (company) accepted.push(...Object.keys(company.given).map(key => `company.${key}`));
 return { answers, inside, company, unknown, accepted };
}
