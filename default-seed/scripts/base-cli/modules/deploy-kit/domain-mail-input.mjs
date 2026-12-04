import { isDeepStrictEqual } from 'node:util';
import { refuse } from '../../cli/errors.mjs';
import { domainMailIssue } from './domain-mail.mjs';

export const DOMAIN_MAIL_INPUT = 'MAIL_SEND_EMAIL';

/** Keep the Business's sender and recipient restrictions together with its settings. */
export function withDomainMailInput(declaration, env) {
 const value = env?.[DOMAIN_MAIL_INPUT];
 if (value === undefined) {
  if (declaration.send_email !== undefined && env?.MAIL_PROVIDER?.trim() === 'none') {
   const { send_email, ...rest } = declaration;
   return { ...rest, vars: { ...rest.vars, MAIL_PROVIDER: 'none' } };
  }
  return declaration;
 }
 let send_email;
 try { send_email = JSON.parse(value); }
 catch { throw refuse(`${DOMAIN_MAIL_INPUT} must be the JSON send_email array from the mail.domain answer. Nothing was built or uploaded.`); }
 const vars = { ...declaration.vars, MAIL_PROVIDER: env.MAIL_PROVIDER?.trim(), MAIL_FROM: env.MAIL_FROM?.trim() };
 const issue = domainMailIssue(send_email, vars);
 if (issue) throw refuse(`${DOMAIN_MAIL_INPUT} and its mail settings: ${issue} Nothing was built or uploaded.`);
 if (declaration.send_email !== undefined && (!isDeepStrictEqual(declaration.send_email, send_email) ||
  declaration.vars?.MAIL_PROVIDER !== vars.MAIL_PROVIDER || declaration.vars?.MAIL_FROM !== vars.MAIL_FROM)) {
  throw refuse(`${DOMAIN_MAIL_INPUT} and its mail settings conflict with send_email and vars in the deploy declaration. Supply one consistent mail.domain answer. Nothing was built or uploaded.`);
 }
 return { ...declaration, send_email, vars };
}

// A deploy that omits the binding would delete the live grant. Only an explicit
// provider input can authorize that switch; a seed default or automatic relay cannot.
export function checkDomainMailReplacement(settings, declaration, env, automaticMail = false) {
 if (!settings) return;
 const live = settings.bindings?.find(item => item.type === 'send_email' && item.name === 'EMAIL');
 const desired = declaration.send_email?.[0];
 if (desired) {
  // A committed grant can narrow an existing one. Only the current Business
  // answer authorizes adding senders, recipients, or an unrestricted destination.
  const within = key => Array.isArray(live[key]) && Array.isArray(desired[key]) &&
   desired[key].every(address => live[key].includes(address));
  if (live && within('allowed_sender_addresses') &&
      (live.allowed_destination_addresses === undefined || within('allowed_destination_addresses')) &&
      Object.keys(live).every(key => ['type', 'name', 'allowed_sender_addresses', 'allowed_destination_addresses'].includes(key))) return;
  if (!automaticMail && env[DOMAIN_MAIL_INPUT] !== undefined) {
   // Use the same parser and conflict checks as the public deploy command.
   withDomainMailInput(declaration, env);
   return;
  }
  throw refuse('This deploy would grant new EMAIL sending authority. Supply the full current MAIL_SEND_EMAIL, MAIL_PROVIDER and MAIL_FROM answer to approve the grant. Nothing was uploaded.');
 }
 if (!live) return;
 const supplied = binding => {
  const key = declaration.secrets?.find(item => item.binding === binding)?.environment;
  return key && env[key]?.trim();
 };
 const provider = supplied('MAIL_PROVIDER') || (declaration.vars?.MAIL_PROVIDER === 'none' && env.MAIL_PROVIDER?.trim() === 'none' ? 'none' : undefined);
 // The original answer already says cloudflare. Dropping just its binding does
 // not choose REST; an explicit REST account distinguishes that switch.
 if (!automaticMail && (['none', 'rer', 'sendgrid', 'resend'].includes(provider) || provider === 'cloudflare' && supplied('MAIL_ACCOUNT_ID'))) return;
 throw refuse('This Worker already has an EMAIL binding. Supply MAIL_SEND_EMAIL, MAIL_PROVIDER and MAIL_FROM from the mail.domain answer to keep its restrictions, or explicitly select the replacement MAIL_PROVIDER. Nothing was uploaded.');
}
