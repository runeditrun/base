import { rerInvocation } from './shared.mjs';
import { missing, refuse } from './errors.mjs';
import { realSender } from './production-mail.mjs';
import { validateRerConfig } from '../modules/mail/src/adapters/rer/contract.mjs';
import { MAIL_INPUTS } from '../modules/deploy-kit/mail-inputs.mjs';

// Turning mail on after an install with mail off (MAIL_PROVIDER=none) is a change of the Worker's mail settings as a
// whole. The settings a secret change can set are the ones the declaration lists as deploy secrets; whatever it does not
// name, the Worker keeps, so a key set beside a held MAIL_PROVIDER=none leaves mail off. These checks run before any
// provider request and refuse a change that would leave the mail settings in pieces.
const RELAY = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY'];
const OWN_KEYS = ['MAIL_API_KEY', 'SENDGRID_API_KEY', 'RESEND_API_KEY', 'MAIL_PROVIDER_API_KEY'];
const MAIL = [...new Set([...RELAY, ...OWN_KEYS, 'MAIL_ACCOUNT_ID', ...MAIL_INPUTS])];
const SENDING = MAIL.filter(name => !['MAIL_PROVIDER', 'MAIL_FROM'].includes(name));
const present = value => typeof value === 'string' && Boolean(value.trim());
const secretsOf = declaration => (Array.isArray(declaration.secrets) ? declaration.secrets : []).filter(item => typeof item?.binding === 'string');
const inOrder = names => MAIL.filter(name => names.includes(name)).concat(names.filter(name => !MAIL.includes(name)));

/** What a secret change can switch on this declaration: `relay` when all four relay settings are deploy secrets, and `own`,
 * the names that put the seed on its own provider (empty when MAIL_PROVIDER is not a deploy secret). */
export function mailSwitch(declaration) {
 const secrets = secretsOf(declaration), has = name => secrets.some(item => item.binding === name);
 const key = OWN_KEYS.find(has);
 const own = has('MAIL_PROVIDER') ? ['MAIL_PROVIDER', ...(has('MAIL_FROM') ? ['MAIL_FROM'] : []), ...(key ? [key] : [])] : [];
 return { relay: RELAY.every(has), own };
}

/** The sentence a mail-off deploy ends with: the exact commands that turn mail on for this declaration. */
export function mailOnLater({ relay, own } = {}, environment = 'production', explicitOff = false) {
 const deploy = `${rerInvocation()} deploy --environment ${environment}`;
 const lines = [];
 if (relay) {
  if (!explicitOff) lines.push(`from a computer connected to the Business, run ${deploy} with no MAIL_ settings to request a relay sender.`);
  lines.push(`for Run Edit Run's owner-only relay, run \`${rerInvocation()} business call mail.sender --tool NAME --address URL --env-file FILE\`, then ${deploy} --env-file FILE --set-secret NAMES using the returned set_secret list.`);
 }
 if (own?.length > 1) lines.push(`for your own provider, put ${own.join(', ')} in an owned 0600 env file and run ${deploy} --env-file FILE --set-secret ${own.join(',')}.`);
 if (!lines.length) lines.push(`deploy again with this seed's mail inputs (MAIL_PROVIDER, its sender and its key) in the environment or --env-file.`);
 return `Turn mail on later: ${lines.join(' Or ')}`;
}

/** Every mail setting a change touches goes in one version, and a provider switch names everything that provider sends with. */
export function checkMailSecretChange(declaration, named, env, again) {
 const secrets = secretsOf(declaration), item = name => secrets.find(entry => entry.binding === name);
 const declared = MAIL.filter(item), value = name => env[item(name).environment];
 if (!named.some(name => declared.includes(name))) return;
 const full = names => `${again} --set-secret ${inOrder([...new Set(names)]).join(',')}`;
 const left = declared.filter(name => !named.includes(name) && present(value(name)));
 if (left.length) throw refuse(`--set-secret ${named.join(',')} changes this Worker's mail, and the environment or --env-file also sets ${left.join(', ')}, which this change would not send: the Worker would keep what it holds (after an install with mail off, MAIL_PROVIDER=none, and nothing is sent). Set them together: ${full([...named, ...left])}. Nothing was changed.`);
 const provider = named.includes('MAIL_PROVIDER') ? value('MAIL_PROVIDER').trim() : undefined;
 // The relay URL is only ever set with the relay selected: beside another provider's key it would hand a later connected
 // deploy all four relay names, and that deploy would replace the key with a relay sender.
 if (named.includes('MAIL_RELAY_URL') && provider !== 'rer') throw refuse(`MAIL_RELAY_URL is set only together with MAIL_PROVIDER=rer and the relay's MAIL_FROM and MAIL_API_KEY: ${full([...named, 'MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_API_KEY'])} with the private values installed by \`${rerInvocation()} business call mail.sender --tool NAME --address URL --env-file FILE\`. Nothing was changed.`);
 if (provider === undefined) return;
 if (provider === 'none') {
  const sending = named.filter(name => SENDING.includes(name));
  if (sending.length) throw refuse(`MAIL_PROVIDER=none turns outbound email off, and ${sending.join(', ')} would bind a way to send. Set MAIL_PROVIDER=none on its own, then remove ${sending.length > 1 ? 'them' : 'it'} with ${again} --unset-secret ${sending.join(',')}. Nothing was changed.`);
  return;
 }
 let needed = [];
 if (provider === 'rer') {
  needed = ['MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY'].filter(name => item(name) && !named.includes(name));
  if (!needed.length) {
   try { validateRerConfig({ relayUrl: value('MAIL_RELAY_URL') }); }
   catch { throw refuse(`MAIL_RELAY_URL must be the https relay URL installed by \`${rerInvocation()} business call mail.sender --tool NAME --address URL --env-file FILE\`. Nothing was changed.`); }
  }
 } else if (['sendgrid', 'resend'].includes(provider)) {
  if (item('MAIL_FROM') && !named.includes('MAIL_FROM') && !realSender(declaration.vars?.MAIL_FROM)) needed.push('MAIL_FROM');
  // The provider's own key: MAIL_API_KEY, its native key or the shared provider key, never the other provider's.
  const keys = OWN_KEYS.filter(name => item(name) && name !== (provider === 'sendgrid' ? 'RESEND_API_KEY' : 'SENDGRID_API_KEY'));
  if (keys.length && !keys.some(name => named.includes(name))) needed.push(keys[0]);
 }
 if (needed.length) throw missing(`MAIL_PROVIDER=${provider} sends only with ${needed.join(', ')} set in the same change: the Worker would otherwise switch provider and keep the sender and key it holds (none after an install with mail off). Put ${needed.length > 1 ? 'them' : 'it'} in the environment or an owned 0600 --env-file and run ${full([...named, ...needed])}. Nothing was changed.`);
}

/** A change that moves MAIL_PROVIDER off the relay (to the seed's own provider or to none): the Worker may still hold the
 * relay's MAIL_RELAY_URL, and with all four relay settings held a later connected `rer deploy` would read the new key as a
 * dead relay key and put the relay back. The caller removes MAIL_RELAY_URL in a following version. */
export function leavesRelay(declaration, named, env) {
 const secrets = secretsOf(declaration), item = name => secrets.find(entry => entry.binding === name);
 return Boolean(item('MAIL_RELAY_URL') && item('MAIL_PROVIDER') && named.includes('MAIL_PROVIDER') && !named.includes('MAIL_RELAY_URL') && env[item('MAIL_PROVIDER').environment]?.trim() !== 'rer');
}

/** The relay's settings by binding, as this declaration lists them as deploy secrets. */
export const relayBindings = declaration => RELAY.filter(name => secretsOf(declaration).some(item => item.binding === name));

/** A plain deploy keeps every mail secret the Worker holds and sends only the ones it lacks. Mail settings given beside
 * held ones would leave the Worker's mail in pieces (a held MAIL_PROVIDER=none or own provider beside the relay's URL
 * and key), so that is refused with the one secret change that sets them whole. Given settings the Worker holds already
 * are kept as held, and the returned line says so. `live` names the secrets the Worker holds. */
export function heldMailChange(declaration, env, live, again, names = MAIL) {
 const given = secretsOf(declaration).filter(item => names.includes(item.binding) && present(env[item.environment])).map(item => item.binding);
 // Mail off is a plain variable, not a secret: a Worker that holds no provider and no way to send has nothing it could mix with.
 const mailOff = !live.some(name => ['MAIL_PROVIDER', 'MAIL_RELAY_URL', ...OWN_KEYS].includes(name))
  && secretsOf(declaration).some(item => item.binding === 'MAIL_PROVIDER' && env[item.environment]?.trim() === 'none');
 const held = given.filter(name => live.includes(name)), fresh = given.filter(name => !live.includes(name) && !(mailOff && name === 'MAIL_PROVIDER'));
 if (!held.length) return;
 // A change of sender or key without the provider would pair them with the provider the Worker holds (the relay's, say).
 const provider = live.includes('MAIL_PROVIDER') && !given.includes('MAIL_PROVIDER') && secretsOf(declaration).some(item => item.binding === 'MAIL_PROVIDER');
 const command = `${again} --set-secret ${inOrder(provider ? [...given, 'MAIL_PROVIDER'] : given).join(',')}${provider ? ', with MAIL_PROVIDER in the file set to the provider these settings are for' : ''}`;
 if (fresh.length) throw refuse(`This Worker already holds ${held.join(', ')}, and a deploy keeps what it holds, so the ${fresh.join(', ')} you gave would sit beside them and its mail would be in pieces. Change its mail in one step: ${command}. Nothing was built or uploaded.`);
 return `Mail: this Worker keeps the ${held.join(', ')} it holds; a deploy does not replace ${held.length > 1 ? 'them' : 'it'}. To use the values you gave instead, run ${command}.`;
}

/** A secret change that sets a sending key without MAIL_PROVIDER on a Worker holding the relay's MAIL_RELAY_URL would pair
 * the key with the relay: refused, naming the change with the provider. `live` names the secrets the Worker holds. */
export function relayKeyChange(declaration, named, live, again) {
 const keys = named.filter(name => [...OWN_KEYS, 'MAIL_ACCOUNT_ID'].includes(name));
 if (!live.includes('MAIL_RELAY_URL') || named.includes('MAIL_PROVIDER') || named.includes('MAIL_RELAY_URL') || !keys.length) return;
 if (!secretsOf(declaration).some(item => item.binding === 'MAIL_PROVIDER')) return;
 throw refuse(`This Worker sends through Run Edit Run's relay (it holds MAIL_RELAY_URL), and --set-secret ${named.join(',')} would pair ${keys.join(', ')} with it. Name the provider in the same change: ${again} --set-secret ${inOrder([...named, 'MAIL_PROVIDER']).join(',')} with MAIL_PROVIDER in the file set to the provider these settings are for. Nothing was changed.`);
}
