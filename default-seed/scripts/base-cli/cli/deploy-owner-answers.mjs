import { rerInvocation, shared } from './shared.mjs';
import { missing } from './errors.mjs';
import { MAIL_INPUTS } from '../modules/deploy-kit/mail-inputs.mjs';

// Public installer fields a seed also requires at deployment.
export function ownerAnswerFields(declaration, setupManifest) {
 const fields = Array.isArray(setupManifest?.fields) ? setupManifest.fields : [];
 const claim = setupManifest?.steps?.find?.(step => step?.type === 'owner-claim');
 const supplied = new Set([claim?.emailField, claim?.tokenField, 'displayName', ...MAIL_INPUTS].filter(Boolean));
 return (Array.isArray(declaration?.secrets) ? declaration.secrets : []).flatMap(item => {
  const field = fields.find(entry => entry?.name === item?.binding);
  if (!field || field.kind === 'secret' || item.optional === true || item.default !== undefined || supplied.has(item.binding) || typeof item.environment !== 'string') return [];
  return [{ binding: item.binding, environment: item.environment, label: field.label ?? item.binding, ...(typeof field.help === 'string' && field.help.trim() ? { help: field.help.trim() } : {}) }];
 });
}

/** The owner answers this environment does not supply. */
export const absentOwnerAnswers = (declaration, setupManifest, env) => ownerAnswerFields(declaration, setupManifest).filter(item => !env[item.environment]?.trim());

/** Fills each absent owner answer from the checkout's setup settings (what the owner gave rer setup); returns the bindings filled. */
export async function fillOwnerAnswers({ root, declaration, setupManifest, settings, env }) {
 const asked = absentOwnerAnswers(declaration, setupManifest, env);
 if (!asked.length) return [];
 const { readSettings } = await shared('adapter-settings.mjs');
 const { savedSetupAnswers } = await import('./setup-answers.mjs');
 const keys = asked.map(item => item.binding);
 const saved = await savedSetupAnswers({ root }, { safeKeys: keys });
 const defaults = Object.fromEntries(setupManifest.fields.filter(field => keys.includes(field.name) && typeof field.default === 'string').map(field => [field.name, field.default]));
 const values = { ...defaults, ...(settings ? (await readSettings(root, settings)).values : {}), ...saved };
 return asked.filter(item => typeof values[item.binding] === 'string' && values[item.binding].trim()).map(item => { env[item.environment] = values[item.binding]; return item.binding; });
}

const sentence = text => /[.!?]$/.test(text) ? text : `${text}.`;
const described = item => `${item.label} (${item.environment})${item.help ? `: ${sentence(item.help)}` : '.'}`;

/** One line per answer for a dry run's "Needed for a real deploy" list. */
export const ownerAnswerNeeds = asked => asked.map(item => `company setting: ${described(item)}`);

/** The one request a real deploy stops with, before anything is built. */
export function ownerAnswersRequest(asked, { product, again, envFile }) {
 const one = asked.length === 1;
 return [`${product} needs ${one ? 'one answer' : `${asked.length} answers`} from the company setup before it deploys:`,
  ...asked.map(item => `  - ${described(item)}`),
  `Use the company's records or Business profile. Put ${asked.map(item => `${item.environment}='...'`).join(', ')} in ${envFile ? `the --env-file ${envFile}` : 'an owned 0600 --env-file'} (or answer ${one ? 'it' : 'them'} once with ${rerInvocation()} setup --answers) and run ${again}. Nothing was built or uploaded.`].join('\n');
}

export const ownerAnswersMissing = (asked, context) => missing(ownerAnswersRequest(asked, context));
