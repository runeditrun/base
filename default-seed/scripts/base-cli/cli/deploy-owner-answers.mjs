import { rerInvocation, shared } from './shared.mjs';
import { missing } from './errors.mjs';
import { MAIL_INPUTS } from '../modules/deploy-kit/mail-inputs.mjs';

// An owner answer is a fact only the owner can give (a business postal address, a name printed on mail) that the
// hosted app needs before its owner can work: a seed declares it once, as a public field in its setup manifest
// (rer-setup.json: label and help say what it is and why) that its deploy declaration binds as a required secret
// with no default. rer setup takes it (--answers or the prompt) and keeps it in the checkout's private settings;
// deploy reads it from there, so it is asked once. When nobody has given it, a dry run lists it and a real deploy
// stops before anything is built, with one request an agent can put to the owner as it stands.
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
 if (!asked.length || !settings) return [];
 const { readSettings } = await shared('adapter-settings.mjs');
 const values = (await readSettings(root, settings)).values;
 return asked.filter(item => typeof values[item.binding] === 'string' && values[item.binding].trim()).map(item => { env[item.environment] = values[item.binding]; return item.binding; });
}

const sentence = text => /[.!?]$/.test(text) ? text : `${text}.`;
const described = item => `${item.label} (${item.environment})${item.help ? `: ${sentence(item.help)}` : '.'}`;

/** One line per answer for a dry run's "Needed for a real deploy" list. */
export const ownerAnswerNeeds = asked => asked.map(item => `an answer only the owner can give, ${described(item)}`);

/** The one request a real deploy stops with, before anything is built. */
export function ownerAnswersRequest(asked, { product, again, envFile }) {
 const one = asked.length === 1;
 return [`${product} needs ${one ? 'one answer' : `${asked.length} answers`} only its owner can give before it deploys:`,
  ...asked.map(item => `  - ${described(item)}`),
  `Ask the owner for ${one ? 'it' : 'them'} in one request now (from a Business set-up, as the need in your session report); never invent ${one ? 'it' : 'them'}. Then put ${asked.map(item => `${item.environment}='...'`).join(', ')} in ${envFile ? `the --env-file ${envFile}` : 'an owned 0600 --env-file'} (or answer ${one ? 'it' : 'them'} once with ${rerInvocation()} setup --answers) and run ${again}. Nothing was built or uploaded.`].join('\n');
}

export const ownerAnswersMissing = (asked, context) => missing(ownerAnswersRequest(asked, context));
