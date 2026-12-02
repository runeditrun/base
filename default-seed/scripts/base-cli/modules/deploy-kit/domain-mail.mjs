import { parseAddress } from '../mail/src/core/validation.mjs';

const address = value => {
  try { return parseAddress(value).email; } catch { return undefined; }
};
const mailboxes = value => Array.isArray(value) && value.length > 0 && value.every(email => typeof email === 'string' && address(email) === email);

export function domainMailIssue(bindings, vars) {
  if (bindings === undefined) return;
  const entry = Array.isArray(bindings) && bindings.length === 1 && bindings[0];
  if (!entry || entry.name !== 'EMAIL' || !Object.keys(entry).every(key => ['name', 'allowed_sender_addresses', 'allowed_destination_addresses'].includes(key))
    || !mailboxes(entry.allowed_sender_addresses)
    || entry.allowed_destination_addresses !== undefined && !mailboxes(entry.allowed_destination_addresses)) {
    return 'send_email must be the EMAIL binding from the mail.domain answer, with allowed_sender_addresses and its allowed_destination_addresses when present.';
  }
  if (vars?.MAIL_PROVIDER !== 'cloudflare') return 'Set vars.MAIL_PROVIDER to cloudflare as given in the mail.domain settings.';
  if (!entry.allowed_sender_addresses.includes(address(vars.MAIL_FROM))) {
    return 'Set vars.MAIL_FROM to a sender allowed by the EMAIL binding from mail.domain.';
  }
}
