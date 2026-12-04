import { hasConfirmedRemovalId, receiptBindings } from '../modules/deploy-kit/removal-inventory.mjs';
import { readRecordedOwnerState } from '../modules/deploy-kit/owner.mjs';
import { turnstileNeedLine } from './deploy-turnstile.mjs';
import { invalid } from './errors.mjs';
import { ownerAnswerFields, ownerAnswerNeeds } from './deploy-owner-answers.mjs';

export const cloudflareCredentials = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'];
const tokenPage = 'https://dash.cloudflare.com/profile/api-tokens';
// The account permissions the deploy kit's requests need, by what the declaration uses.
const resourcePermissions = { d1: 'D1', r2: 'Workers R2 Storage', kv: 'Workers KV Storage', queues: 'Queues' };

export async function removalPermissions(statePath, dryRun) {
 const state = await readRecordedOwnerState(statePath);
 return ['Workers Scripts: Read', ...Object.entries(resourcePermissions)
  .filter(([kind]) => Object.keys(state.owned[kind]).length || receiptBindings(state, kind).length)
  .map(([kind, label]) => {
   const canDelete = !dryRun && Object.values(state.owned[kind]).some(entry => hasConfirmedRemovalId(kind, entry));
   return label + (canDelete ? ': Edit' : ': Read');
  })];
}

// A project may name its own deploy guide in deploy.json: an https page a stranger can open.
export function deployGuide(declaration) {
 const value = declaration?.deployGuide;
 if (value === undefined) return undefined;
 let url;
 try { url = new URL(value); } catch {}
 if (typeof value !== 'string' || url?.protocol !== 'https:' || url.username || url.password) throw invalid('deploy.json deployGuide must be an https URL of the project\'s deploy guide, without credentials.');
 return value;
}

/** The account permissions an API token needs to deploy this declaration (the run site's /docs/hosting lists the same). */
export const deployPermissions = declaration => ['Workers Scripts: Edit', ...Object.entries(resourcePermissions)
 .filter(([kind]) => declaration[kind]?.length).map(([, label]) => label + ': Edit'), ...(declaration.turnstile ? ['Turnstile: Edit'] : [])];

// Where a person gets the Cloudflare values: the project's guide, else the token page and the permissions.
function credentialHelp(declaration) {
 const guide = deployGuide(declaration);
 if (guide) return [`Follow this project's deploy guide: ${guide}`];
 return [`Create an account API token at ${tokenPage} with these account permissions: ${deployPermissions(declaration).join(', ')}. Copy your account ID from the Cloudflare dashboard.`];
}

export function missingCredentialsMessage(declaration, env, { dryRun = false, signIn, removalGrants, previewRemoval } = {}) {
 const absent = cloudflareCredentials.filter(name => !env[name]?.trim());
 const purpose = removalGrants
  ? (previewRemoval ? 'preview removal' : 'remove the recorded resources') + ' from your Cloudflare account. Nothing was changed.'
  : 'deploy to your Cloudflare account. Nothing was deployed.';
 return [...(dryRun ? ['Dry run cannot read the target secret bindings without Cloudflare credentials.'] : []),
  `${absent.join(' and ')} ${absent.length > 1 ? 'are' : 'is'} required to ${purpose}`,
  ...(removalGrants ? [`Create an account API token at ${tokenPage} with these account permissions: ${removalGrants.join(', ')}.`] : credentialHelp(declaration)),
  'Set them in your environment or an owned 0600 --env-file, then run the same deploy command again.',
  ...(dryRun ? ['Needed for a real deploy (the dry run could not check the target):', ...neededForRealDeploy({declaration,env,signIn}).map(item => `  - ${item}`)] : [])].join('\n');
}

// Naming a binding by the environment name a person sets can turn "MAIL_API_KEY (or
// SENDGRID_API_KEY)" into the same name twice: say each name once.
function onceEach(text) {
 return text
  .replace(/\b([A-Z][A-Z0-9_]*) or \1\b/g, '$1')
  .replace(/\b([A-Z][A-Z0-9_]*) \(or ([^)]*)\)/g, (all, first, rest) => {
   const others = [...new Set(rest.split(' / ').map(name => name.trim()))].filter(name => name !== first);
   return others.length ? `${first} (or ${others.join(' / ')})` : first;
  });
}

// Setup guidance and failed dry-run inputs. After target resolution, held
// secrets no longer count as missing local inputs.
export function neededForRealDeploy({ declaration, env, signIn, secretsChecked = false, setupManifest }) {
 const declared = (Array.isArray(declaration.secrets) ? declaration.secrets : []).filter(item => item?.environment);
 // Sign-in names its inputs by binding; a person sets the environment name the declaration maps to it.
 const mail = signIn && onceEach(declared.reduce((text, item) => item.binding === item.environment ? text : text.replace(new RegExp(`\\b${item.binding}\\b`, 'g'), item.environment), signIn));
 const listed = name => cloudflareCredentials.includes(name) || mail && new RegExp(`\\b${name}\\b`).test(mail);
 const secrets = secretsChecked ? [] : [...new Set(declared.filter(item => !item.optional && !env[item.environment]?.trim()).map(item => item.environment))].filter(name => !listed(name));
 const credentials = secretsChecked ? [] : cloudflareCredentials.filter(name => !env[name]?.trim());
 // A public setup field the declaration requires is the owner's answer: say what it is, not only its name.
 const answers = ownerAnswerFields(declaration, setupManifest).filter(item => secrets.includes(item.environment));
 return [
  ...(credentials.length ? [`${credentials.join(' and ')} (${credentialHelp(declaration).join(' ')})`] : []),
  ...secrets.filter(name => !answers.some(item => item.environment === name)),
  ...ownerAnswerNeeds(answers),
  ...(mail ? [`production sign-in mail: ${mail}${deployGuide(declaration) ? ` (see ${deployGuide(declaration)})` : ''}`] : []),
  ...(!secretsChecked && turnstileNeedLine(declaration, env) ? [turnstileNeedLine(declaration, env)] : []),
 ];
}

export function reportNeeded(store, needed) {
 if (!needed.length) return;
 store.report('Needed for a real deploy (this dry run went ahead without them):');
 for (const item of needed) store.report(`  - ${item}`);
}
