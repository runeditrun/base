import { withDomainMailInput } from './domain-mail-input.mjs';
export { DOMAIN_MAIL_INPUT } from './domain-mail-input.mjs';

// The names Base's mail code reads and a Business's mail steps hand out: mail.sender's, and mail.mailbox's for a
// HappyToHelp tool (its conversation mailbox; without them HappyToHelp's mail stays owner-only and its mailbox never
// binds). A seed that has mail (its declaration names MAIL_PROVIDER) takes each of them as an optional deploy secret
// even where its deploy.json does not list it, so an owner who gives one (a mail step's answer, or their own provider's
// settings, in the environment or an owned 0600 --env-file) gets it bound
// as given, over the release's shipped default, with no edit to deploy.json. A name the owner does not give binds the
// shipped default (a public setting, as before) or stays unbound; a name the Worker holds is kept. A seed that lists one of
// the public names itself as an optional secret and keeps its shipped default in vars has declared the same thing, so it
// is the same public setting: without this, the var and the secret of one name could not both bind and the deploy refused
// it as invalid-public-variable (Easel 0.2.2, walk e, MAIL_FROM).
const PUBLIC = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'TEXT_RELAY_URL',
 'MAIL_MODE', 'MAIL_RECIPIENTS', 'H2H_RER_MAIL_VERSION', 'RER_MAILBOX_ID', 'RER_MAIL_ADDRESS', 'RER_MAIL_CONTROL_URL'];
// Key-shaped names are always redacted, so they cannot carry a public default: one the seed ships as a var stays a var.
const PRIVATE = ['MAIL_SUBSCRIBE_SITE_KEY', 'MAIL_API_KEY', 'RER_MAIL_INGRESS_KEY'];
export const MAIL_INPUTS = Object.freeze([...PUBLIC, ...PRIVATE]);
const present = value => typeof value === 'string' && Boolean(value.trim());

/** The declaration a deploy plans from. With `env`, a listed mail secret read from another name (Dial's MAIL_API_KEY from
 * SENDGRID_API_KEY) takes the name as given when only that one is supplied. Returns the same object when nothing changes. */
export function withMailInputs(declaration, env) {
 if (!declaration || typeof declaration !== 'object' || declaration.secrets !== undefined && !Array.isArray(declaration.secrets)) return declaration;
 const committedDomain = declaration.send_email !== undefined;
 declaration = withDomainMailInput(declaration, env);
 const secrets = declaration.secrets ?? [], vars = declaration.vars && typeof declaration.vars === 'object' ? declaration.vars : {};
 // A mail.domain answer declares its public settings with the binding. Upload these as variables in
 // the same version as EMAIL, replacing any previously held settings with the same names.
 if (committedDomain || declaration.send_email !== undefined) {
  const domainSettings = ['MAIL_PROVIDER', 'MAIL_FROM'];
  return {
   ...declaration,
   secrets: secrets.filter(item => !domainSettings.includes(item?.binding)).map(item => {
    if (item?.binding !== 'MAIL_API_KEY') return item;
    const { default: _default, ...key } = item;
    return { ...key, optional: true };
   }),
   ...(Array.isArray(declaration.publicSettings) ? { publicSettings: declaration.publicSettings.filter(name => !domainSettings.includes(name)) } : {}),
  };
 }
 const listed = name => secrets.some(item => item?.binding === name);
 if (!listed('MAIL_PROVIDER') && !Object.hasOwn(vars, 'MAIL_PROVIDER')) return declaration;
 const added = MAIL_INPUTS.filter(name => !listed(name) && !(PRIVATE.includes(name) && Object.hasOwn(vars, name)));
 const given = item => env && MAIL_INPUTS.includes(item?.binding) && typeof item.environment === 'string' && item.environment !== item.binding
  && !present(env[item.environment]) && present(env[item.binding]);
 const publicSettings = Array.isArray(declaration.publicSettings) ? declaration.publicSettings : [];
 const defaulted = PUBLIC.filter(name => !publicSettings.includes(name) && typeof vars[name] === 'string' && secrets.some(item => item?.binding === name && item.optional === true));
 if (!added.length && !defaulted.length && !secrets.some(given)) return declaration;
 return {
  ...declaration,
  secrets: [...secrets.map(item => given(item) ? { ...item, environment: item.binding } : item), ...added.map(binding => ({ binding, environment: binding, optional: true }))],
  publicSettings: [...publicSettings, ...defaulted, ...added.filter(name => PUBLIC.includes(name) && !publicSettings.includes(name))],
 };
}
