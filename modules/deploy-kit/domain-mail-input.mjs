import { isDeepStrictEqual } from 'node:util';
import { refuse } from '../../cli/errors.mjs';
import { domainMailIssue } from './domain-mail.mjs';

export const DOMAIN_MAIL_INPUT = 'MAIL_SEND_EMAIL';

export function mailSetting(declaration, env, name) {
 const mapped = declaration.secrets?.find(item => item?.binding === name)?.environment;
 return env?.[mapped]?.trim() || env?.[name]?.trim();
}

// Once a domain answer is resolved its two public bindings leave the secret list.
export function domainMailEnvironment(declaration, env) {
 if (env?.[DOMAIN_MAIL_INPUT] === undefined) return env;
 return {...env, MAIL_PROVIDER: mailSetting(declaration, env, 'MAIL_PROVIDER'), MAIL_FROM: mailSetting(declaration, env, 'MAIL_FROM')};
}

/** Keep the Business's sender and recipient restrictions together with its settings. */
export function withDomainMailInput(declaration, env) {
 const value = env?.[DOMAIN_MAIL_INPUT];
 if (value === undefined) {
  if (declaration.send_email !== undefined && mailSetting(declaration, env, 'MAIL_PROVIDER') === 'none') {
   const { send_email, ...rest } = declaration;
   return { ...rest, vars: { ...rest.vars, MAIL_PROVIDER: 'none' } };
  }
  return declaration;
 }
 let send_email;
 try { send_email = JSON.parse(value); }
 catch { throw refuse(`${DOMAIN_MAIL_INPUT} must be the JSON send_email array from the mail.domain answer. Nothing was built or uploaded.`); }
 const vars = { ...declaration.vars, MAIL_PROVIDER: mailSetting(declaration, env, 'MAIL_PROVIDER'), MAIL_FROM: mailSetting(declaration, env, 'MAIL_FROM') };
 const issue = domainMailIssue(send_email, vars);
 if (issue) throw refuse(`${DOMAIN_MAIL_INPUT} and its mail settings: ${issue} Nothing was built or uploaded.`);
 if (declaration.send_email !== undefined && (!isDeepStrictEqual(declaration.send_email, send_email) ||
  declaration.vars?.MAIL_PROVIDER !== vars.MAIL_PROVIDER || declaration.vars?.MAIL_FROM !== vars.MAIL_FROM)) {
  throw refuse(`${DOMAIN_MAIL_INPUT} and its mail settings conflict with send_email and vars in the deploy declaration. Supply one consistent mail.domain answer. Nothing was built or uploaded.`);
 }
 return { ...declaration, send_email, vars };
}

// Called only for the authenticated pending version. Older records omitted
// the grant: both readbacks must then explicitly show both restrictions.
export function pendingMailGrant(pending, live) {
 const grants = bindings => bindings?.filter(row => row.type === 'send_email');
 const active = grants(live.version.resources?.bindings);
 const saved = pending.domainMail?.send_email?.[0];
 if (!saved && !active?.[0]?.allowed_destination_addresses?.length) return;
 const expected = saved ? [{type:'send_email', ...saved}] : active;
 if (expected.length !== 1 || expected[0].name !== 'EMAIL' || !expected[0].allowed_sender_addresses?.length ||
     !isDeepStrictEqual(active, expected) || !isDeepStrictEqual(grants(live.settings.bindings), expected)) {
  throw refuse('The pending EMAIL grant could not be verified on the active Worker version and settings.');
 }
 return expected[0];
}

// A deploy that omits the binding would delete the live grant. Only an explicit
// provider input can authorize that switch; a seed default or automatic relay cannot.
export function checkDomainMailReplacement(settings, declaration, env, automaticMail = false, {receipt, pendingGrant, version, providerInput = mailSetting(declaration, env, 'MAIL_PROVIDER')} = {}) {
 if (!settings) return;
 const live = settings.bindings?.find(item => item.type === 'send_email' && item.name === 'EMAIL');
 const confirmed = pendingGrant || receipt?.config?.send_email?.[0];
 const active = version?.resources?.bindings?.find(item => item.name === 'EMAIL' && item.type === 'send_email');
 const desired = declaration.send_email?.[0];
 if (desired) {
  // A committed grant can narrow an existing one. Only the current Business
  // answer authorizes adding senders, recipients, or an unrestricted destination.
  const within = grant => grant && ['allowed_sender_addresses', 'allowed_destination_addresses'].every(key => {
   if (key === 'allowed_destination_addresses' && grant[key] === undefined) return !confirmed?.[key];
   return Array.isArray(grant[key]) && Array.isArray(desired[key]) && desired[key].every(address => grant[key].includes(address));
  }) && Object.keys(grant).every(key => ['type', 'name', 'allowed_sender_addresses', 'allowed_destination_addresses'].includes(key));
  if (within(confirmed) && within(live) && within(active)) return;
  if (!automaticMail && env[DOMAIN_MAIL_INPUT] !== undefined) {
   // Use the same parser and conflict checks as the public deploy command.
   withDomainMailInput(declaration, env);
   return;
  }
  throw refuse('This deploy would grant new EMAIL sending authority. Supply the full current MAIL_SEND_EMAIL, MAIL_PROVIDER and MAIL_FROM answer to approve the grant. Nothing was uploaded.');
 }
 if (!live && !active && !confirmed) return;
 const supplied = binding => {
  const key = declaration.secrets?.find(item => item.binding === binding)?.environment;
  return key && env[key]?.trim();
 };
 // The original answer already says cloudflare. Dropping just its binding does
 // not choose REST; an explicit REST account distinguishes that switch.
 if (!automaticMail && (['none', 'rer', 'sendgrid', 'resend'].includes(providerInput) || providerInput === 'cloudflare' && supplied('MAIL_ACCOUNT_ID'))) return;
 throw refuse('This Worker already has an EMAIL binding. Supply MAIL_SEND_EMAIL, MAIL_PROVIDER and MAIL_FROM from the mail.domain answer to keep its restrictions, or explicitly select the replacement MAIL_PROVIDER. Nothing was uploaded.');
}
