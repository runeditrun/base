import { rerInvocation, shared } from './shared.mjs';
import { savedSetupAnswers } from './setup-answers.mjs';
import { missing } from './errors.mjs';
import { MAIL_INPUTS } from '../modules/deploy-kit/mail-inputs.mjs';

// Resolve declared business facts from the company's setup before a deploy.
function deploySetupFields(declaration, setupManifest) {
 const fields = Array.isArray(setupManifest?.fields) ? setupManifest.fields : [];
 const claim = setupManifest?.steps?.find?.(step => step?.type === 'owner-claim');
 const supplied = new Set([claim?.emailField, claim?.tokenField, 'displayName', ...MAIL_INPUTS].filter(Boolean));
 return (Array.isArray(declaration?.secrets) ? declaration.secrets : []).flatMap(item => {
  const field = fields.find(entry => entry?.name === item?.binding);
  if (!field || field.kind === 'secret' || item.default !== undefined || supplied.has(item.binding) || typeof item.environment !== 'string') return [];
  return [{ binding: item.binding, environment: item.environment, label: field.label ?? item.binding,
   ...(typeof field.help === 'string' && field.help.trim() ? { help: field.help.trim() } : {}),
   optional: item.optional === true, postalAddress: field.prefill === 'company-address' }];
 });
}

export const ownerAnswerFields = (declaration, setupManifest) => deploySetupFields(declaration, setupManifest).filter(item => !item.optional);
export const postalAddressInputs = (declaration, setupManifest) => deploySetupFields(declaration, setupManifest).filter(item => item.postalAddress);

/** The owner answers this environment does not supply. */
export const absentOwnerAnswers = (declaration, setupManifest, env) => ownerAnswerFields(declaration, setupManifest).filter(item => !env[item.environment]?.trim());

/** Fills each absent owner answer from the checkout's setup settings (what the owner gave rer setup); returns the bindings filled. */
export async function fillOwnerAnswers({ root, declaration, setupManifest, settings, env }) {
 const asked = deploySetupFields(declaration, setupManifest).filter(item => (!item.optional || item.postalAddress) && !env[item.environment]?.trim());
 if (!asked.length) return [];
 const safeKeys = asked.map(item => item.binding);
 const saved = await savedSetupAnswers({ root }, { safeKeys });
 const { readSettings } = await shared('adapter-settings.mjs');
 const runtime = settings ? (await readSettings(root, settings)).values : {};
 const filled = [];
 for (const item of asked) {
  const field = setupManifest.fields.find(field => field.name === item.binding);
  const value = [saved?.[item.binding], runtime[item.binding], field.default].find(value => typeof value === 'string' && value.trim());
  if (value !== undefined) { env[item.environment] = value; filled.push(item.binding); }
 }
 return filled;
}

const sentence = text => /[.!?]$/.test(text) ? text : `${text}.`;
const described = item => `${item.label} (${item.environment}${item.binding === item.environment ? '' : ` for ${item.binding}`})${item.help ? `: ${sentence(item.help)}` : '.'}`;

/** One line per answer for a dry run's "Needed for a real deploy" list. */
export const ownerAnswerNeeds = asked => asked.map(item => `company setup field: ${described(item)}`);

/** The one request a real deploy stops with, before anything is built. */
export function ownerAnswersRequest(asked, { product, again, envFile }) {
 const one = asked.length === 1;
 return [`${product} needs ${one ? 'one answer' : `${asked.length} answers`} from the company setup before it deploys:`,
  ...asked.map(item => `  - ${described(item)}`),
  `Use the company's profile or handover for these values. Supply them through ${envFile ? `--env-file ${envFile}` : 'an owned 0600 --env-file'} or ${rerInvocation()} setup --answers FILE, then run ${again}. Nothing was built or uploaded.`].join('\n');
}

export const ownerAnswersMissing = (asked, context) => missing(ownerAnswersRequest(asked, context));
