import { cloudflare } from '../modules/deploy-kit/provider.mjs';
import { workerSettings } from '../modules/deploy-kit/owner.mjs';
import { missing, refuse } from './errors.mjs';

const providers = new Set(['resend', 'sendgrid', 'rer', 'cloudflare', 'none']);
function publicProvider(value) {
 if (value !== undefined && !providers.has(value)) throw refuse('The selected Worker mail provider is unsupported. Select an approved public MAIL_PROVIDER value.');
 return value;
}

function plaintextProvider(settings) {
 if (!settings) return;
 if (!Array.isArray(settings.bindings)) throw refuse('The Worker settings could not confirm its current mail provider.');
 const rows = settings.bindings.filter(item => item?.name === 'MAIL_PROVIDER');
 if (rows.length > 1 || rows.some(row => !['plain_text','secret_text'].includes(row.type))) throw refuse('The Worker has an ambiguous MAIL_PROVIDER binding.');
 if (rows[0]?.type === 'plain_text') {
  if (typeof rows[0].text !== 'string') throw refuse('The Worker settings omitted its public MAIL_PROVIDER value.');
  return publicProvider(rows[0].text);
 }
}

export async function resolveTargetMail({declaration,target,env,options,recordedOrigin,signal}) {
 const binding = declaration.secrets?.find(item => item.binding === 'MAIL_PROVIDER');
 const selected = publicProvider(env.MAIL_PROVIDER), alias = publicProvider(binding && env[binding.environment]);
 if (selected !== undefined && alias !== undefined && selected !== alias) throw refuse('MAIL_PROVIDER and its declared alias disagree. Supply one consistent provider.');
 let mailProvider = alias ?? selected, origin;
 const checkMail = settings => {
  if (options.remove) return;
  const live = plaintextProvider(settings);
  if (live !== undefined && live !== mailProvider) throw refuse('The selected mail provider differs from the deployed MAIL_PROVIDER. Keep its provider while this Worker inherits its mail credential.');
 };
 if (!options.dryRun) {
  if (!env.CLOUDFLARE_ACCOUNT_ID?.trim() || !env.CLOUDFLARE_API_TOKEN?.trim()) throw missing('Supply CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to the trusted deployment controller.');
  const api = cloudflare({accountId:env.CLOUDFLARE_ACCOUNT_ID, token:env.CLOUDFLARE_API_TOKEN, requestSignal:() => signal});
  if (!options.remove) {
   const current = await workerSettings(api,target.worker);
   mailProvider ??= plaintextProvider(current);
   checkMail(current);
   const {subdomain} = await api.request('/workers/subdomain');
   if (typeof subdomain !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) throw refuse('Cloudflare did not confirm the intended workers.dev subdomain.');
   origin = 'https://' + target.worker + '.' + subdomain + '.workers.dev';
   if (recordedOrigin !== undefined && recordedOrigin !== origin) throw refuse('The recorded origin differs from the intended Worker’s workers.dev address.');
  }
 }
 if (binding && mailProvider !== undefined) env[binding.environment] = mailProvider;
 return {mailProvider, origin, checkMail};
}
