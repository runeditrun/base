import { main as owner } from '../modules/deploy-kit/owner-cli.mjs';
import { publicOrigin } from '../modules/deploy-kit/public-origin.mjs';
import { hookState } from './deploy-hook-record.mjs';
import { mailBusiness, rememberMailBusiness } from './deploy-mail-record.mjs';
import { cloudflareCredentials } from './deploy-needs.mjs';
import { reconcile } from './business/errors.mjs';
import { toolRefusal } from './business/refusal.mjs';
import { businessCommand } from './business/invocation.mjs';
import { refuse } from './errors.mjs';
import { installationName, senderNames } from './deploy-mail-sender-name.mjs';

// Day-one mail for a deploy on the person's own Cloudflare: a seed that can send through Run Edit Run's relay (it
// declares MAIL_PROVIDER, MAIL_FROM, MAIL_RELAY_URL and MAIL_API_KEY as deploy secrets), deployed from a computer
// connected to a Business, gets the sender a Business tool gets from the door's mail.sender. The relay mails only the
// Business owner's verified address. The key goes only into this run's environment and so to the Worker's secret.
const RELAY = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY'];
// The rest of mail.sender's answer, when the platform gives it: the text relay and the subscribe form's Turnstile sitekey,
// without which a seed can mail only the owner (its visitors are confirmed only through the relay's subscriber calls).
// The deploy kit declares each as given (mail-inputs.mjs), so a seed that does not read one is unaffected.
const EXTRA = ['TEXT_RELAY_URL', 'MAIL_SUBSCRIBE_SITE_KEY'];
// Any of these supplied means the person chose their own mail, and rer leaves it to them.
const CHOSEN = [...RELAY, 'SENDGRID_API_KEY', 'RESEND_API_KEY', 'MAIL_PROVIDER_API_KEY', 'MAIL_ACCOUNT_ID'];
const present = value => typeof value === 'string' && Boolean(value.trim());

// The relay's four settings as the declaration lists them; a missing one is undefined. Only a declaration with all
// four gets the deploy's own MAIL_PROVIDER=none when no sender could be had.
export const relayDeclarations = declaration => RELAY.map(binding => (Array.isArray(declaration.secrets) ? declaration.secrets : []).find(item => item?.binding === binding));

/** Returns undefined when this is not rer's to decide (including a Worker that already holds a working relay sender or
 * the person's own mail: the sign-in preflight counts it through the same live secret names), `{values, replace, tool,
 * settings}` for a fresh sender (values by environment name; `replace` names the relay settings the Worker already holds,
 * such as MAIL_PROVIDER=none from a deploy with mail off, which the upload would keep), or `{off: reason}` when no sender
 * could be had. `credentialNames` is a function returning the seed's declared mail credential secrets. With `firstDeployOnly`
 * (a routed pin older than the sender request), an existing Worker keeps its mail. A first deploy that gets no sender
 * also returns undefined so the sign-in preflight evaluates the seed's mail settings and any selected Auth SSO install. */
export async function deployMailSender(input) {
 const sender = await businessSender(input);
 if (!input.firstDeployOnly || !sender?.off) return sender;
 const reason = sender.off.replace(/\s*[\r\n]+\s*/g, ' ').replace(/[.\s]+$/, '').replace(/,? (?:and|then) deploy again$/, '');
 input.report(`No mail sender from Run Edit Run: ${reason}. Continuing with this seed's own mail settings. This release asks for a sender only on its first deploy.`);
}

async function businessSender({ root, declaration, declarationPath, env, options, name, brandName, ownerEmail, localOnlyKeys, report, addSecret, credentialNames, businessConnection, firstDeployOnly = false }) {
 const secrets = Array.isArray(declaration.secrets) ? declaration.secrets : [];
 const relay = relayDeclarations(declaration);
 if (options.dryRun || declaration.send_email !== undefined || relay.some(item => !item)) return;
 if (secrets.some(item => CHOSEN.includes(item?.binding) && present(env[item.environment])) || CHOSEN.some(key => present(env[key]))) return;
 // Without Cloudflare access nothing is deployed: the deploy's own checks name what is missing.
 if (cloudflareCredentials.some(key => !present(env[key]))) return;
 const environment = options.environment ?? 'production', state = await hookState(root, environment);
 const { origin, exists, liveSecrets, keepMail } = await owner(['address', '--declaration', declarationPath, '--environment', environment, ...(state ? ['--state', state] : [])], env, { cwd: root, localOnlyKeys, checkMail: true });
 if (keepMail || firstDeployOnly && exists) return;
 // Mail the person set up in their own provider (held native credentials, declared or not) is theirs: rer leaves it.
 const own = [...CHOSEN, ...await credentialNames?.() ?? []].filter(key => !RELAY.includes(key));
 if (own.some(key => liveSecrets.includes(key))) return;
 const holdsKey = liveSecrets.includes('MAIL_API_KEY');
 if (holdsKey && !RELAY.every(binding => liveSecrets.includes(binding))) return;
 const business = await businessConnection.pairing();
 // A key another Business issued is not dead because this computer is connected to a different one now.
 if (holdsKey && business?.businessId) { const issuer = await mailBusiness(root, environment); if (issuer && issuer !== business.businessId) return; }
 let credential;
 try { credential = await businessConnection.deviceCredential(); }
 catch (error) {
  // Only the OS credential store failing is handled here; the read happens before anything is built or uploaded.
  if (error?.storageUnavailable === undefined) throw error;
  const said = error.message.replace(/[.\s]+$/, '');
  // A Worker that holds a sender keeps it, as when the Business is out of reach: the deploy goes on and says so.
  if (holdsKey) { report(`Warning: this computer's Business credential could not be read (${said}), so rer did not check Run Edit Run's mail sender; this Worker keeps the sender it already holds.`); return; }
  throw refuse(`${said}. Nothing was built or uploaded. Deploy again when it answers, or supply this seed's own mail settings.`);
 }
 // A Worker holding a sender stays as it is unless the Business says that sender is gone (below).
 if (holdsKey && !credential) return;
 if (!business?.origin || !business.businessId || !business.executorId) return { off: `this computer is not connected to a Business. Connect it with ${businessCommand('connect --business ID')} and deploy again` };
 if (business.revoked) return { off: `this computer's Business pairing was revoked` };
 if (!credential) return { off: `this computer's Business credential is missing` };
 const address = publicOrigin(declaration, env) ?? origin;
 if (!address) return holdsKey ? undefined : { off: 'this deploy has no https address yet; set its public origin and deploy again' };
 const tools = senderNames(name, brandName ?? await installationName(root), environment);
 let door, handover;
 try {
  ({ door, result: handover } = await businessConnection.readHandover());
 } catch (error) {
  // A held sender is not put at risk by a Business that is out of reach: the deploy goes on with it.
  if (holdsKey) return;
  // The Business answered no (pairing revoked, refused): there is no sender. A Business it could not reach stops the deploy.
  if (error.definiteRefusal) return { off: error.message };
  throw refuse(`${error.message} No sender was requested. Nothing was built or uploaded.`);
 }
 const verified = handover?.structuredContent?.owner_email;
 // The platform keys a sender by tool alone and a new one replaces the old: never replace a live sender that belongs to another address.
 const norm = value => String(value ?? '').trim().replace(/\s+/g, ' ');
 const listed = Array.isArray(handover?.structuredContent?.mail_senders) ? handover.structuredContent.mail_senders : [];
 const liveFor = name => listed.find(item => norm(item?.tool) === norm(name));
 // The Worker's own sender may be at its workers.dev origin or at the public origin it moved to: the relay does not check the address.
 const mine = new Set([address, origin].filter(Boolean).map(value => new URL(value).origin));
 // This Worker's sender under one of its names, else the first name no other Worker holds, else the first (refused below).
 const tool = tools.find(name => liveFor(name) && mine.has(liveFor(name).address)) ?? tools.find(name => !liveFor(name)) ?? tools[0];
 const live = liveFor(tool);
 const elsewhere = live && !mine.has(live.address);
 // This Worker's live senders under other names: the seed's name from before senders took the installation's, or an
 // earlier installation name. With one of them the held key works, so renaming it is optional: anything that stops the
 // new sender keeps the held one, says why, and the deploy goes on.
 const earlier = live && !elsewhere ? [] : listed.filter(item => mine.has(item?.address) && norm(item?.tool) !== norm(tool)).map(item => norm(item.tool));
 const keep = holdsKey && earlier.length > 0;
 const off = reason => {
  if (!keep) return { off: reason };
  report(`Mail: this Worker keeps its sender "${earlier[0]}"; rer could not rename it to "${tool}": ${reason.replace(/[.\s]+$/, '')}.`);
  return undefined;
 };
 if (holdsKey) {
  // The Worker's key works while the Business lists a live sender for this tool at this address. Otherwise it is dead
  // (the computer was disconnected or the sender revoked) and gets a new one, unless that would stop another Worker's.
  if (handover?.isError || !Array.isArray(handover?.structuredContent?.mail_senders) || live && !elsewhere) return;
  if (elsewhere) return off(`this Worker's relay key is no longer live and ${tool} has a live sender for ${live.address}, which a new one would stop. Revoke it with ${businessCommand(`call mail.sender.revoke --tool "${tool}"`)} or deploy this copy under another --environment, then deploy again`);
 }
 if (handover?.isError || typeof verified !== 'string') return { off: refused(handover, 'the Business owner has no verified email address') };
 if (ownerEmail !== undefined && (!present(ownerEmail) || ownerEmail.trim().toLowerCase() !== verified.trim().toLowerCase())) return off(`this app's owner email is not the Business owner's verified address, the only one Run Edit Run's relay mails. Set OWNER_EMAIL to that address and deploy again`);
 if (elsewhere) return off(`${tool} already has a live sender for ${live.address}; a new one would stop that Worker's mail. Revoke it with ${businessCommand(`call mail.sender.revoke --tool "${tool}"`)} or deploy this copy under another --environment`);
 // A lost reply may hide a key replacement. Never echo any part of a failed issuance.
 const unknown = () => refuse(`Business did not confirm mail.sender. ${reconcile} Check sender status for this address. Nothing was built or uploaded.`);
 let answer;
 try { answer = await door.call('mail.sender', { tool, address }); }
 catch (error) {
  if (error.beforeTool) throw refuse('Authorization failed before sender issuance. Nothing was built or uploaded.');
  if (error.definiteRefusal) return off('Business refused the sender request. Check sender status.');
  throw unknown();
 }
 const sender = answer?.structuredContent;
 if (answer?.isError) return off(refused(answer, 'Business refused the sender request'));
 if (sender?.settings?.MAIL_PROVIDER !== 'rer' || !present(sender.secret?.MAIL_API_KEY)) throw unknown();
 const given = { ...sender.settings, MAIL_API_KEY: sender.secret.MAIL_API_KEY };
 addSecret(given.MAIL_API_KEY);
 await rememberMailBusiness(root, environment, business.businessId);
 report(`Mail: ${tool} sends through Run Edit Run's relay, to the Business owner's verified address only. Its key goes to this Worker's MAIL_API_KEY secret and nowhere else.`);
 for (const old of earlier) report(`Mail: this Worker's earlier sender "${old}" is still listed on the Business and no longer used. Revoke it with ${businessCommand(`call mail.sender.revoke --tool "${old}"`)}.`);
 const extras = EXTRA.filter(binding => present(given[binding]));
 const environmentOf = binding => secrets.find(item => item?.binding === binding)?.environment ?? binding;
 return { values: Object.fromEntries([...relay.map(item => [item.environment, given[item.binding]]), ...extras.map(binding => [environmentOf(binding), given[binding]])]),
  replace: [...RELAY, ...extras].filter(binding => liveSecrets.includes(binding)), tool, settings: sender.settings };
}

const refused = (result, otherwise) => toolRefusal(result).message ?? otherwise;
