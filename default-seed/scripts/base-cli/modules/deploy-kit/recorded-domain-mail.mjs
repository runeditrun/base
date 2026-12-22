import { choosesMailProvider, mailSetting } from './domain-mail-input.mjs';
import { join, resolve } from 'node:path';
import { confirmedPendingMail, uncertainMail } from './pending-domain-mail.mjs';
import { cloudflare } from './provider.mjs';
import { activeWorker } from './worker.mjs';
import { unidentifiedFirst } from './first-owner-claim.mjs';
import { matchesPendingUpload, ownerStateTarget, readOwnerState } from './owner.mjs';

// Reconstruct the last explicit domain answer for a credentials-only retry.
// The receipt supplies plan inputs, never consent. The uploader compares the
// resulting plan to current Worker settings again under the deployment lock.
export async function recordedDomainMail(root, environment, state, declaration, env, {offline = false, automaticMail = false, fetch, signal, onPendingUpload} = {}) {
 if (declaration.secrets !== undefined && !Array.isArray(declaration.secrets)) return {declaration};
 const missingCredentials = !offline && (!env.CLOUDFLARE_ACCOUNT_ID?.trim() || !env.CLOUDFLARE_API_TOKEN?.trim());
 if (missingCredentials && !onPendingUpload) return {declaration};
 const statePath = resolve(root, state ?? join('.rer', 'deploy', environment + '.json'));
 const target = await ownerStateTarget({ accountId: missingCredentials ? env.CLOUDFLARE_ACCOUNT_ID?.trim() : env.CLOUDFLARE_ACCOUNT_ID }, { project: declaration.project, environment, statePath, offline:offline || missingCredentials });
 const { receipt, mailOff, pendingUpload, owned } = await readOwnerState(statePath, target);
 // The first settings read can fail here, before the upload controller runs.
 if (pendingUpload || owned.publicWorker?.pending) onPendingUpload?.({worker:!!pendingUpload, publicWorker:!!owned.publicWorker?.pending, unidentified:unidentifiedFirst({pendingUpload})});
 if (missingCredentials) return {declaration};
 if (mailOff && (!pendingUpload || pendingUpload.domainMail === null) && !mailSetting(declaration, env, 'MAIL_PROVIDER')) {
  const provider = declaration.secrets?.find(item => item.binding === 'MAIL_PROVIDER')?.environment ?? 'MAIL_PROVIDER';
  return { declaration, retainedOff: { [provider]: 'none' }, publicOff: Boolean(pendingUpload || receipt?.config?.vars?.MAIL_PROVIDER === 'none' && !receipt.secrets?.includes('MAIL_PROVIDER')) };
 }
 if (!pendingUpload && declaration.send_email !== undefined) return {declaration};
 const mailInput = name => /^(?:MAIL_|SENDGRID_API_KEY$|RESEND_API_KEY$|TEXT_RELAY_URL$)/.test(name);
 if (pendingUpload && !automaticMail && choosesMailProvider(declaration, env)) return {declaration};
 if (!pendingUpload && (Object.keys(env).some(name => mailInput(name) && env[name]?.trim()) ||
     declaration.secrets?.some(item => mailInput(item?.binding) && env[item.environment]?.trim()))) return {declaration};
 let config = pendingUpload ? pendingUpload.domainMail : receipt?.config;
 if (pendingUpload && config === undefined) {
  if (offline) throw uncertainMail();
  const api = cloudflare({accountId:target.accountId, token:env.CLOUDFLARE_API_TOKEN, fetch, requestSignal:() => signal});
  const live = await activeWorker(api, target.worker);
  if (!matchesPendingUpload(pendingUpload, live)) throw uncertainMail();
  config = confirmedPendingMail(pendingUpload, live);
  if (!config && receipt?.config?.send_email && !mailOff) throw uncertainMail();
 }
 if (!config?.send_email) return {declaration};
 for (const name of ['MAIL_PROVIDER','MAIL_FROM']) {
  const partial = mailSetting(declaration, env, name);
  if (partial && partial !== config.vars[name]) throw uncertainMail();
 }
 return { restoredDomain:true, declaration: { ...declaration, send_email: config.send_email, vars: { ...declaration.vars, MAIL_PROVIDER: config.vars.MAIL_PROVIDER, MAIL_FROM: config.vars.MAIL_FROM } } };
}
