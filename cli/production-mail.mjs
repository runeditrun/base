import { rerInvocation } from './shared.mjs';
import { readFile } from 'node:fs/promises';
import { contained } from './project.mjs';
import { refuse } from './errors.mjs';
import { parseAddress } from '../modules/mail/src/core/validation.mjs';
import { deliveryDeclarationSources } from './delivery-declarations.mjs';
import { mailCredentialSecretNames } from '../modules/delivery-producer/declarations.mjs';
import { validateRerConfig } from '../modules/mail/src/adapters/rer/contract.mjs';
import { validateMailSenders } from '../modules/delivery-producer/mail.mjs';
import { sourceMailSenders } from './deploy-variables.mjs';
import { switchableDefaults } from './deploy-settings.mjs';
import { domainMailIssue } from '../modules/deploy-kit/domain-mail.mjs';
import { withMailInputs } from '../modules/deploy-kit/mail-inputs.mjs';
import { withDomainMailInput } from '../modules/deploy-kit/domain-mail-input.mjs';
import { secretBinding } from '../modules/deploy-kit/worker.mjs';

const providers = ['resend', 'sendgrid', 'cloudflare', 'rer'];
// Bindings that can send mail. MAIL_PROVIDER=none contradicts every one of them.
const sendingBindings = ['MAIL_API_KEY', 'SENDGRID_API_KEY', 'RESEND_API_KEY', 'MAIL_PROVIDER_API_KEY', 'MAIL_ACCOUNT_ID', 'MAIL_RELAY_URL'];
const nativeCredential = { sendgrid: 'SENDGRID_API_KEY', resend: 'RESEND_API_KEY' };
const present = value => typeof value === 'string' && Boolean(value.trim());
// The sender forms the mail runtime sends from: a bare address or "Display Name <address>".
const sender = value => { try { parseAddress(value); return true; } catch { return false; } };
const SENDER = "MAIL_FROM is not set or is empty (set it in your environment or owned 0600 --env-file to a mailbox on your provider's verified domain: name@domain or Display Name <name@domain>)";
const fixtureSender = value => {
 if (!sender(value)) return false;
 const domain = parseAddress(value).email.toLowerCase().split('@')[1];
 return /(?:^|\.)(?:invalid|example|test|localhost)$/.test(domain)
  || /(?:^|\.)example\.(?:com|net|org)$/.test(domain);
};
const placeholderSender = value => {
 if (!sender(value)) return false;
 const { email } = parseAddress(value), [local, domain] = email.toLowerCase().split('@');
 return fixtureSender(value)
  || /^(?:your-?domain|your-?business|fake|placeholder|changeme)\./.test(domain)
  || /^(?:fake|placeholder|change-?me|replace-?me|your-?email|your-?name|you)(?:[+._-]|$)/.test(local);
};

export const realSender = value => sender(value) && !placeholderSender(value);
// Which rule a given sender broke, in words. A value that is no address is never echoed (it may be a key pasted in the
// wrong line); one that parsed shows only its domain or name, which are public, never the whole value.
export const senderRule = value => {
 if (!sender(value)) return `is not an address the mail runtime can send from (the value is not shown): it must be a bare address (name@domain) or Display Name <name@domain>${/^\s*["']|["']\s*$/.test(value) ? '; it still has quotation marks around it' : ''}`;
 const { email } = parseAddress(value), [local, domain] = email.toLowerCase().split('@');
 if (fixtureSender(value)) return `uses the domain ${domain}, which is reserved for examples and tests and which no mail relay delivers from`;
 return /^(?:your-?domain|your-?business|fake|placeholder|changeme)\./.test(domain) ? `uses the placeholder domain ${domain}` : `uses the placeholder name ${local}@, which is not a mailbox you own`;
};
/** The refusal for a MAIL_FROM that is set but is no real sender: where it came from, the rule it broke, a valid shape,
 * the one edit, and the command to run next. */
export const senderProblem = (value, source, fix, again) => `MAIL_FROM (from ${source}) ${senderRule(value)}. A valid value is a mailbox on your mail provider's verified domain: name@domain or Display Name <name@domain>. ${fix}, then run ${again}.`;
// The MAIL_PROVIDER values a deploy accepts, with `none` only for a seed that signs its owner in without mail.
export const providerChoices = mailOffSignIn => `${providers.slice(0, -1).join(', ')} or ${providers.at(-1)}${mailOffSignIn ? ', or none to turn outbound email off' : ''}`;

// A seed that signs its owner in without mail declares the command on its adapter
// (`mailOffSignIn`: one line naming a command the person runs from the checkout).
export function mailOffSignInCommand(adapter) {
 const command = adapter?.mailOffSignIn;
 return typeof command === 'string' && command.trim() && command.length <= 300 && !/[\u0000-\u001f\u007f]/.test(command) ? command.trim() : undefined;
}

// Packaging can declare inputs that a product's deploy adapter adds to the
// root declaration later. Read that source contract, never arbitrary ambient
// keys or the adapter's executable source, before any build or provider write.
// `ownerUpload`: rer's own deploy uploads the Worker from the deploy declaration, so a Wrangler file's sender is one more
// shipped default there. A seed's native uploader binds its Wrangler vars itself: a given sender never overrides those.
export async function productionMail(root, declaration, env, declarationPath = 'deploy.json', adapter, mailOffSignIn = mailOffSignInCommand(adapter), notice = () => {}, ownerUpload = adapter?.deploy?.managesHostedOwner === true, again = `${rerInvocation()} deploy --dry-run`) {
 declaration = withDomainMailInput(declaration, env);
 const mailIssue = domainMailIssue(declaration.send_email, declaration.vars);
 if (mailIssue) throw refuse(`${declarationPath}: ${mailIssue} Nothing was built or uploaded.`);
 const domainMail = declaration.send_email !== undefined;
 if (domainMail) declaration = withMailInputs(declaration);
 const bindings = { ...declaration.vars }, secrets = new Set(), publicInputs = new Set(), declaredProviders = new Set(), credentialDeclarations = [];
 const senders = [{ source: `${declarationPath} vars.MAIL_FROM`, value: declaration.vars?.MAIL_FROM, given: domainMail }];
 senders.push(...(await sourceMailSenders(root, adapter)).map(item => ({ ...item, bound: !ownerUpload })));
 let senderFix = `Edit vars.MAIL_FROM in ${declarationPath}`, senderSource = senders[0].source;
 const environmentFix = name => `Set ${name} in your environment or owned 0600 --env-file`;
 for (const secret of declaration.secrets ?? []) {
  secrets.add(secret.binding);
  if (present(env[secret.environment])) {
   if (secret.binding === 'MAIL_FROM') senders.push({ source: `${declarationPath} secrets.MAIL_FROM from ${secret.environment} (environment or --env-file)`, value: env[secret.environment], given: true });
   bindings[secret.binding] = env[secret.environment];
   if (secret.binding === 'MAIL_FROM') { senderFix = environmentFix(secret.environment); senderSource = `${secret.environment} in your environment or --env-file`; }
  }
 }
 for (const [path, select] of deliveryDeclarationSources) {
  let text;
  try { text = await readFile(await contained(root, path, { optional: true }), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  let spec;
  try { spec = select(JSON.parse(text)); }
  catch { throw refuse(`Restore a valid mail deployment declaration at ${path}. Nothing was built or uploaded.`); }
  if (!spec) continue;
  senders.push({ source: `${path} publicVariables.MAIL_FROM`, value: spec.publicVariables?.MAIL_FROM });
  for (const name of spec.publicVariableNames ?? []) publicInputs.add(name);
  for (const [name, value] of Object.entries(spec.publicVariables ?? {})) {
   if (!(name in bindings) || name === 'MAIL_PROVIDER' && bindings[name] === 'later') {
    bindings[name] = value;
    if (name === 'MAIL_FROM') { senderFix = `Edit publicVariables.MAIL_FROM in ${path}`; senderSource = `${path} publicVariables.MAIL_FROM`; }
   }
  }
  for (const name of [...(spec.secretNames ?? []), ...(spec.optionalSecretNames ?? [])]) {
   secrets.add(name);
   // A root secret's explicit environment-to-binding mapping wins.
   if (!(domainMail && ['MAIL_PROVIDER', 'MAIL_FROM'].includes(name)) && !declaration.secrets?.some(secret => secret.binding === name) && present(env[name])) {
    bindings[name] = env[name];
    if (name === 'MAIL_FROM') senders.push({ source: `${path} secret MAIL_FROM (environment or --env-file)`, value: env[name], given: true });
    if (name === 'MAIL_FROM') { senderFix = environmentFix(name); senderSource = `${name} in your environment or --env-file`; }
   }
  }
  for (const provider of spec.mail?.providers ?? []) if (providers.includes(provider)) declaredProviders.add(provider);
  try { credentialDeclarations.push(...mailCredentialSecretNames(spec.mail).map(name => ({ name, path }))); }
  catch (error) { throw refuse(`Restore a valid mail credential declaration at ${path}: ${error.message}. Nothing was built or uploaded.`); }
 }
 // The seed's declared mail credentials are secrets of this deployment, or the declaration is wrong.
 for (const { name, path } of credentialDeclarations) if (!secrets.has(name)) throw refuse(`${path} mail.credentialSecretNames names ${name}, which the deployment does not declare as a secret. Declare it in ${declarationPath} secrets or in the secret names of ${path}, or remove it from the list. Nothing was built or uploaded.`);
 const credentialNames = [...new Set(credentialDeclarations.map(item => item.name))];
 for (const name of publicInputs) if (present(env[name])) {
  if (domainMail && ['MAIL_PROVIDER', 'MAIL_FROM'].includes(name)) continue;
  if (name === 'MAIL_FROM') senders.push({ source: 'public MAIL_FROM (environment or --env-file)', value: env[name], given: true });
  bindings[name] = env[name];
  if (name === 'MAIL_FROM') { senderFix = environmentFix(name); senderSource = `${name} in your environment or --env-file`; }
 }
 // Outbound email is off only when the deployment says so in words: a seed that
 // declares a mail-less sign-in command and a MAIL_PROVIDER setting, with an
 // explicit `none` for it. A missing or deferred value ('later', 'direct') never
 // turns mail off.
 if (!domainMail && mailOffSignIn && present(env.MAIL_PROVIDER) && env.MAIL_PROVIDER.trim() === 'none' && 'MAIL_PROVIDER' in bindings) bindings.MAIL_PROVIDER = 'none';
 const off = bindings.MAIL_PROVIDER === 'none';
 // The sender the owner gives (environment or --env-file, or the Business relay's) is the one bound: it wins over the
 // defaults the release ships (deploy.json, the packaging, and Wrangler vars when rer uploads; a company's earlier
 // vars.MAIL_FROM edit included), and rer says so in one line. Given senders must agree with each other and with a native
 // uploader's Wrangler vars; with none given, every source must agree.
 const given = senders.filter(item => item.given && present(item.value));
 try { validateMailSenders(given.length ? [...given, ...senders.filter(item => item.bound)] : senders); }
 catch (error) { throw refuse(`${error.message} Nothing was built or uploaded.`); }
 const replaced = given.length ? senders.filter(item => !item.given && !item.bound && present(item.value) && item.value !== given[0].value) : [];
 if (replaced.length) notice(`Mail: MAIL_FROM comes from what you gave (${given[0].source}), not ${replaced.map(item => `${item.source} (${JSON.stringify(item.value)})`).join(' or ')}: your own value wins over the checkout's default.`);
 let senderIssue;
 if (present(bindings.MAIL_FROM) && !realSender(bindings.MAIL_FROM)) senderIssue = senderProblem(bindings.MAIL_FROM, senderSource, senderFix, again);
 // A declared MAIL_FROM secret the person did not supply may already be bound on the Worker: a redeploy needs no private file for it.
 const senderBoundLive = secrets.has('MAIL_FROM') && !present(bindings.MAIL_FROM);
 const provider = bindings.MAIL_PROVIDER;
 // The MAIL_PROVIDER this deploy binds, by deploy-kit's own rule (secretBinding over the plan's item): a held
 // secret is inherited, a supplied value is sent, an unset switchable setting binds its public default, and an
 // undeclared one stays a plain var. Blank means the Worker gets no sender, unless the Worker holds one (`live`).
 const providerSecret = (declaration.secrets ?? []).find(item => item?.binding === 'MAIL_PROVIDER');
 const publicDefaults = providerSecret ? await switchableDefaults(declaration) : {};
 const providerItem = providerSecret && { ...providerSecret, ...(Object.hasOwn(publicDefaults, 'MAIL_PROVIDER') ? { publicDefault: publicDefaults.MAIL_PROVIDER } : {}) };
 const blankProvider = (live = []) => {
  const bound = providerItem && secretBinding(providerItem, env, live);
  const value = bound ? bound.text : declaration.vars?.MAIL_PROVIDER;
  return bound?.type !== 'inherit' && typeof value === 'string' && !value.trim();
 };
 // A default of the seed's own that names no provider ('direct') says nothing about what the Worker holds. Where the
 // setting is a secret and was not given, the deploy keeps the held one, so mail counts as configured when it is held.
 const heldProvider = Boolean(providerSecret) && !present(env[providerSecret.environment]) && present(provider) && !['later', 'none', ...providers].includes(provider);
 const deferred = !provider || provider === 'later' || heldProvider;
 // Which provider a held setting names cannot be read back: any the seed lists, or any at all where it lists none.
 const choices = new Set(heldProvider && !declaredProviders.size ? providers : declaredProviders);
 if (deferred) for (const [name, key] of Object.entries(nativeCredential)) if (secrets.has(key)) choices.add(name);
 const selected = deferred ? [...choices] : providers.includes(provider) ? [provider] : [];
 const routes = selected.map(provider => {
  const credentialKeys = deferred && !heldProvider && nativeCredential[provider] && !declaredProviders.has(provider) ? [nativeCredential[provider]]
   : ['MAIL_API_KEY', ...(nativeCredential[provider] ? [nativeCredential[provider]] : [])];
  // A seed's direct-provider adapter can declare the contract's shared provider
  // binding. Its explicit environment mapping (or live declared secret) still wins.
  if (nativeCredential[provider] && secrets.has('MAIL_PROVIDER_API_KEY')) credentialKeys.push('MAIL_PROVIDER_API_KEY');
  const declaredCredentials = credentialKeys.filter(key => secrets.has(key));
  // Only resend and sendgrid have a provider key of their own; cloudflare and rer send with MAIL_API_KEY alone.
  const providerKeys = (nativeCredential[provider] ? [nativeCredential[provider]] : []).filter(key => !declaredCredentials.includes(key));
  const credentialText = declaredCredentials.includes('MAIL_API_KEY') && providerKeys.length
    ? `${declaredCredentials.join(' or ')} (or ${providerKeys.join(' / ')})`
    : declaredCredentials.join(' or ') || credentialKeys.join(' or ');
  return live => {
   const has = key => present(bindings[key]) || secrets.has(key) && live.includes(key);
   const workerBinding = domainMail && provider === 'cloudflare';
   let relaySelected = true;
   if (provider === 'rer') try { validateRerConfig({ relayUrl: bindings.MAIL_RELAY_URL }); } catch { relaySelected = !present(bindings.MAIL_RELAY_URL) && has('MAIL_RELAY_URL'); }
   return [
    ...(senderIssue || !sender(bindings.MAIL_FROM) && !(senderBoundLive && live.includes('MAIL_FROM')) ? [senderIssue ?? SENDER] : []),
    ...(!workerBinding && !credentialKeys.some(has) ? [credentialText] : []),
    ...(provider === 'cloudflare' && !workerBinding && !has('MAIL_ACCOUNT_ID') ? ['MAIL_ACCOUNT_ID (REST) or the EMAIL send_email binding from mail.domain'] : []),
    ...(!relaySelected ? ['MAIL_RELAY_URL (assigned HTTPS relay URL)'] : []),
   ];
  };
 });
 return {
  off,
  credentialNames,
  allowedDestinations: declaration.send_email?.[0].allowed_destination_addresses,
  blankProvider,
  providerHeldPossible: Boolean(providerSecret),
  providerEnvironment: providerSecret?.environment,
  offConflicts: off ? sendingBindings.filter(key => present(bindings[key])) : [],
  declared: 'MAIL_PROVIDER' in bindings || publicInputs.has('MAIL_PROVIDER') || secrets.has('MAIL_API_KEY') || selected.length > 0,
  senderIssue,
  fixtureSender: fixtureSender(bindings.MAIL_FROM),
  configured: (live = []) => (!heldProvider || live.includes('MAIL_PROVIDER')) && routes.some(missing => missing(live).length === 0),
  canInspect: (sender(bindings.MAIL_FROM) || senderBoundLive) && !senderIssue && routes.length > 0,
  missing: routes.length && !heldProvider ? routes.map(missing => missing([]).join(', ')).join(' or ') : [
   `MAIL_PROVIDER (${providerChoices()})`,
   ...(!sender(bindings.MAIL_FROM) || senderIssue ? [senderIssue ?? SENDER] : []),
   'MAIL_API_KEY',
  ].join(', '),
 };
}
