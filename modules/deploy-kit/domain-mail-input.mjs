import { isDeepStrictEqual } from 'node:util';
import { refuse } from '../../cli/errors.mjs';
import { domainMailIssue } from './domain-mail.mjs';

export const DOMAIN_MAIL_INPUT = 'MAIL_SEND_EMAIL';

/** Keep the Business's sender and recipient restrictions together with its settings. */
export function withDomainMailInput(declaration, env) {
 const value = env?.[DOMAIN_MAIL_INPUT];
 if (value === undefined) return declaration;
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
