import { isDeepStrictEqual } from 'node:util';
import { refuse } from '../../cli/errors.mjs';
import { domainMailIssue } from './domain-mail.mjs';

export const uncertainMail = () => Object.assign(refuse('The pending EMAIL grant could not be verified on the active Worker version and settings. Keep the deployment record and confirm the complete mail.domain answer before retrying.'), {uncertainMail:true});

export function domainMailConfig(plan) {
 return plan.send_email ? {send_email:plan.send_email, vars:{MAIL_PROVIDER:plan.vars.MAIL_PROVIDER, MAIL_FROM:plan.vars.MAIL_FROM}} : null;
}

// Only a version authenticated against the pending upload may supply its missing
// grant. A missing destination field in an old readback cannot prove that the
// owner authorized unrestricted delivery. New intents explicitly record that choice.
export function confirmedPendingMail(pending, live) {
 const rows = bindings => bindings?.filter(row => row.type === 'send_email');
 const settings = rows(live.settings.bindings), version = rows(live.version.resources?.bindings);
 if (!Array.isArray(version) || !isDeepStrictEqual(settings, version)) throw uncertainMail();
 const saved = pending.domainMail;
 if (!version.length) {
  if (saved) throw uncertainMail();
  return null;
 }
 const {type: _type, ...grant} = version[0];
 if (version.length !== 1 || saved === undefined && !grant.allowed_destination_addresses?.length) throw uncertainMail();
 const vars = {};
 for (const name of ['MAIL_PROVIDER','MAIL_FROM']) {
  const select = bindings => bindings.filter(row => row.name === name);
  const held = select(live.settings.bindings);
  if (held.length !== 1 || held[0].type !== 'plain_text' || !isDeepStrictEqual(held, select(live.version.resources.bindings))) throw uncertainMail();
  vars[name] = held[0].text;
 }
 const config = {send_email:[grant], vars};
 if (domainMailIssue(config.send_email, vars) || saved !== undefined && !isDeepStrictEqual(saved, config)) throw uncertainMail();
 return config;
}
