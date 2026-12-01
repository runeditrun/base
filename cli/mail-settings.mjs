import { invalid, missing } from './errors.mjs';
import { realSender, senderRule } from './production-mail.mjs';
import { providerLabels } from '../modules/delivery-producer/mail.mjs';
import { validateRerConfig } from '../modules/mail/src/adapters/rer/contract.mjs';

// A seed's hosted deploy hook reads its mail from here (`@runeditrun/rer/mail`) instead of keeping its own provider
// list, so every provider Base's mail sender sends through is accepted the same way in every seed. RER managed mail is
// MAIL_PROVIDER=rer with the MAIL_FROM, MAIL_RELAY_URL and MAIL_API_KEY a Business's mail.sender gives; Cloudflare also
// needs MAIL_ACCOUNT_ID; SendGrid and Resend take MAIL_API_KEY or their own SENDGRID_API_KEY / RESEND_API_KEY. Every
// provider needs MAIL_FROM, as Base's generated setup fields require. MAIL_PROVIDER=none turns outbound email off.
const nativeKeys = { sendgrid: { name: 'SENDGRID_API_KEY', prefix: 'SG.' }, resend: { name: 'RESEND_API_KEY', prefix: 're_' } };
const sending = ['MAIL_FROM', 'MAIL_API_KEY', 'MAIL_RELAY_URL', 'MAIL_ACCOUNT_ID', 'SENDGRID_API_KEY', 'RESEND_API_KEY'];
const choices = `${Object.keys(providerLabels).join(', ')}, or none to turn outbound email off`;
const nothing = 'Nothing was built or uploaded.';

/** Returns `{provider: 'none'}` or `{provider, label, from, apiKey, relayUrl?, accountId?}`; throws rer's `missing` or
 * `invalid` naming what to set. With no MAIL_PROVIDER, a MAIL_RELAY_URL means rer and a lone SendGrid or Resend key
 * means that provider. The key never appears in a message. */
export function hostedMailSettings(env = process.env) {
 const value = name => typeof env[name] === 'string' ? env[name].trim() : '';
 const given = value('MAIL_PROVIDER'), key = value('MAIL_API_KEY');
 if (given === 'none') {
  const set = sending.filter(value);
  if (set.length) throw invalid(`MAIL_PROVIDER=none turns outbound email off; remove ${set.join(', ')}. ${nothing}`);
  return { provider: 'none' };
 }
 const detected = Object.keys(nativeKeys).filter(name => value(nativeKeys[name].name) || key.startsWith(nativeKeys[name].prefix));
 const provider = given || (value('MAIL_RELAY_URL') ? 'rer' : detected.length === 1 ? detected[0] : '');
 if (!provider) throw missing(detected.length ? `Both SendGrid and Resend keys are set. Choose one with MAIL_PROVIDER. ${nothing}` : `Set MAIL_PROVIDER (${choices}), MAIL_FROM and the provider's key. For RER managed mail, use the MAIL_FROM, MAIL_RELAY_URL and MAIL_API_KEY your Business's mail.sender gives. ${nothing}`);
 if (!Object.hasOwn(providerLabels, provider)) throw invalid(`MAIL_PROVIDER must be ${choices}, not ${provider}. ${nothing}`);
 const label = providerLabels[provider], own = nativeKeys[provider]?.name;
 const from = value('MAIL_FROM');
 if (!from) throw missing(`Set MAIL_FROM to the sender ${provider === 'rer' ? "your Business's mail.sender gave" : `${label} has verified for you`}. ${nothing}`);
 if (!realSender(from)) throw invalid(`MAIL_FROM ${senderRule(from)}. A valid value is a mailbox on your mail provider's verified domain: name@domain or Display Name <name@domain>. ${nothing}`);
 const apiKey = key || (own ? value(own) : '');
 if (!apiKey) throw missing(`Set ${own ? `MAIL_API_KEY (or ${own})` : 'MAIL_API_KEY'} to your ${label} key. ${nothing}`);
 const settings = { provider, label, from, apiKey };
 const relayUrl = value('MAIL_RELAY_URL');
 if (provider === 'rer') {
  try { validateRerConfig({ relayUrl }); }
  catch { throw (relayUrl ? invalid : missing)(`MAIL_PROVIDER=rer needs MAIL_RELAY_URL: the exact HTTPS relay URL your Business's mail.sender gave, without credentials, a query or a fragment. ${nothing}`); }
  settings.relayUrl = relayUrl;
 } else if (relayUrl) throw invalid(`MAIL_RELAY_URL is RER managed mail's relay; set MAIL_PROVIDER=rer with it, or remove it to send through ${label}. ${nothing}`);
 if (provider === 'cloudflare') {
  const accountId = value('MAIL_ACCOUNT_ID');
  if (!/^[a-f0-9]{32}$/i.test(accountId)) throw (accountId ? invalid : missing)(`MAIL_PROVIDER=cloudflare needs MAIL_ACCOUNT_ID, the 32-character Cloudflare account ID Email Sending is enabled on. ${nothing}`);
  settings.accountId = accountId;
 }
 return settings;
}
