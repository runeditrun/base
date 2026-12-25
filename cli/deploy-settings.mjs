import { shared } from './shared.mjs';
import { MAIL_INPUTS, withMailInputs } from '../modules/deploy-kit/mail-inputs.mjs';
import { DOMAIN_MAIL_INPUT } from '../modules/deploy-kit/domain-mail-input.mjs';
import { importDoor, pairedBindings } from '../modules/deploy-kit/pairing-inputs.mjs';
import { pairingProof } from '../modules/deploy-kit/pairing-proof.mjs';

// What a deployment's declaration says each value is. A value prints in full only
// when the declaration names it a non-secret setting: a declared var, the origin
// variable and its setting, a setup field that is not a secret, or a name in
// "publicSettings". Secret transport alone does not make an explicitly public
// setting private. Credential bindings, private setup fields, a Business pairing's
// trust and undeclared --env-file values stay redacted; the import door's on/off shows.
const PRIVATE_KEYS = ['CLOUDFLARE_ACCOUNT_ID', DOMAIN_MAIL_INPUT];
// What a Business's mail.sender hands every tool, whole. A seed that does not text or take subscribers does not declare
// TEXT_RELAY_URL or MAIL_SUBSCRIBE_SITE_KEY: an agent writes the answer as given, and these stay redacted without a notice.
const MAIL_SENDER_ANSWER = new Set(['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY', 'TEXT_RELAY_URL', 'MAIL_SUBSCRIBE_SITE_KEY']);
// What rer itself reads from a deploy's environment (its provider account, its own controls), never a Worker setting.
const rerOwn = key => /^(?:CLOUDFLARE_|CF_|RER_)/.test(key) && !MAIL_INPUTS.includes(key);
// The names a deploy of rer's own Worker declaration leaves out (see `undeclared`), so its notice says so.
const leftOut = new WeakSet();

export async function settingKinds({ declaration = {}, setupManifest, worker = false } = {}) {
 const { credentialName, credentialValue, credentialValues } = await shared('redaction.mjs');
 const secrets = Array.isArray(declaration.secrets) ? declaration.secrets : [];
 const names = list => (Array.isArray(list) ? list : []).filter(name => typeof name === 'string');
 const fields = Array.isArray(setupManifest?.fields) ? setupManifest.fields : [];
 const privateFields = new Set([...PRIVATE_KEYS, ...fields.filter(field => field?.kind === 'secret').map(field => field.name)]);
 // Select fields describe public choices. Other transported inputs need an
 // explicit publicSettings declaration; an owner email is still private.
 const publicTransport = new Set([importDoor, ...names(declaration.publicSettings), ...fields.filter(field => field?.kind === 'select').map(field => field.name)]);
 const publicBindings = secrets.filter(item => publicTransport.has(item?.binding) &&
  [item.binding, item.environment].every(name => name && !privateFields.has(name) && !credentialName(name)));
 const secret = new Set([...privateFields, ...pairedBindings, pairingProof, ...secrets.filter(item => !publicBindings.includes(item)).flatMap(item => [item?.binding, item?.environment])].filter(Boolean));
 const open = new Set([...Object.keys(declaration.vars ?? {}), importDoor, declaration.originVar, declaration.publicOriginSetting, ...names(declaration.publicSettings), ...fields.filter(field => field?.kind !== 'secret').map(field => field?.name), ...publicBindings.flatMap(item => [item.binding, item.environment])].filter(name => name && !secret.has(name)));
 // Public names never exempt a credential-shaped value from masking.
 const shown = (key, value) => open.has(key) && !pairedBindings.includes(key) && typeof value === 'string' && !credentialValue(value);
 return {
  shown,
  // The values to keep out of output, from every key that is not shown.
  privateValues: env => Object.entries(env).flatMap(([key, value]) => typeof value !== 'string' || shown(key, value) ? [] : (secret.has(key) || credentialValue(value)) ? (value ? [value] : []) : credentialValues({ [key]: value })),
  // Keys the deploy hides by default and the person may declare (mail.sender's answer is written whole, so never named).
  // rer's own Worker deploy (`worker`) binds only what the declaration names, so there each given setting it does not
  // name is left out of the Worker and named, a mail step's answer and a credential included.
  undeclared: keys => {
   if (!worker) return keys.filter(key => !open.has(key) && !secret.has(key) && !credentialName(key) && !MAIL_SENDER_ANSWER.has(key));
   const names = keys.filter(key => !open.has(key) && !secret.has(key) && !rerOwn(key));
   leftOut.add(names);
   return names;
  },
 };
}

// The declaration and setup manifest the deploy will read, loaded early so the
// redaction knows each value's kind. A project that cannot yield them yet
// declares nothing, so every --env-file value stays redacted and the deploy
// itself reports the real error.
export async function declaredSettings(project, options) {
 let declaration, path, setupManifest = project.setupManifest;
 if (!project.adapter) return {};
 try { ({ path, value: declaration } = await (await import('./deploy-command.mjs')).declarationFor(project.root, project.adapter, options)); } catch { return {}; }
 // An owner deploy binds Base's mail inputs as given (mail-inputs.mjs): they are declared, not undeclared --env-file settings.
 const worker = project.adapter.deploy?.managesHostedOwner === true;
 if (worker) declaration = withMailInputs(declaration);
 if (!setupManifest && project.adapter.setup) {
  try { setupManifest = (await (await shared('setup-manifest.mjs')).loadInstallerSeed(project.root, project.adapter)).manifest; } catch { /* the lifecycle reports an invalid manifest */ }
 }
 return { declaration, path, setupManifest, worker };
}

export function undeclaredNotice(names, path) {
 if (leftOut.has(names)) return `This deploy leaves out ${names.join(', ')}: ${path} does not declare ${names.length > 1 ? 'them' : 'it'}, so the Worker gets ${names.length > 1 ? 'none of them' : 'no such setting'} (values are never printed). To deploy one, declare it in ${path} as a secrets entry, and add its name to "publicSettings" when it is a public setting.`;
 return `Undeclared --env-file settings stay out of rer's output: ${names.join(', ')}. To print one, declare it as a non-secret setting: add its name to "publicSettings" in ${path}.`;
}

// Opt-in transport for a public choice with an explicit reset value. Keep this
// distinct from setup select fields: old declarations keep their exact plans.
export async function switchableDefaults(declaration, setupManifest) {
 const kinds = await settingKinds({ declaration, setupManifest });
 return Object.fromEntries((Array.isArray(declaration.secrets) ? declaration.secrets : []).filter(item =>
  item?.optional === true && Array.isArray(declaration.publicSettings) && declaration.publicSettings.includes(item.binding) &&
  kinds.shown(item.binding, declaration.vars?.[item.binding]) && kinds.shown(item.environment, declaration.vars?.[item.binding])
 ).map(item => [item.binding, declaration.vars[item.binding]]));
}

export function switchableDeclarationHelp(path = 'deploy.json') {
 return `For a switchable public setting such as MAIL_PROVIDER, declare its name in publicSettings, its default in vars, and a secrets entry with binding, environment and optional: true in ${path}; keep the same public default in Wrangler vars. Credentials remain secrets.`;
}
