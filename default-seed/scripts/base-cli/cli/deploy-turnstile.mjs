import { turnstileNeed } from '../modules/deploy-kit/turnstile-need.mjs';
import { deployDiagnostic } from '../modules/deploy-kit/diagnostics.mjs';
import { toolRefusal } from './business/refusal.mjs';
import { ApiError } from './business/api.mjs';

// The Cloudflare account permission a person's own token needs to make the widget (deploy-needs lists it with the rest).
export const turnstilePermission = 'Turnstile: Edit';
// The Business tool that makes a widget for a Worker of the grant's account and writes its secret to that Worker.
const tool = 'turnstile.widget';

/** The one line a dry run and local setup name for a seed that declares a bot-check widget. */
export const turnstileNeedLine = (declaration, env = {}) => turnstileNeed(declaration) && !suppliedKeys(declaration, env)
 && `a Cloudflare Turnstile widget for this app's form bot check: rer deploy makes it for the Worker's own address and sets ${turnstileNeed(declaration).siteKey} and ${turnstileNeed(declaration).secret} (with your own Cloudflare token, the token needs ${turnstilePermission}; a deploy under a Business grant gets it from the Business)`;

// A person who gives both keys (environment or --env-file) brings their own widget: rer binds them as given.
const suppliedKeys = (declaration, env) => Object.values(turnstileNeed(declaration)).every(binding => env[declaration.secrets.find(item => item?.binding === binding)?.environment]?.trim());

// Under `rer business run --grant`, the Business makes the widget: its key holds no Turnstile permission.
function businessDelegate(businessConnection) {
 return async ({ worker, binding }) => {
  let answer;
  // Nothing reached the Worker when the Business cannot be asked or refuses: a plain refusal, never a pending change.
  try { answer = await (await businessConnection.door()).call(tool, { worker, secret_binding: binding }); }
  catch (error) { throw Object.assign(new Error(`rer could not ask the Business for ${tool}: ${String(error.message).replace(/[.\s]+$/, '')}`), { definiteRefusal: error instanceof ApiError || error.plain === true, plain: true }); }
  if (answer?.isError || typeof answer?.structuredContent?.sitekey !== 'string') {
   // The platform's own words, and the link its refusal gives when the owner must act (a Cloudflare reconnect).
   const { message: said, reconnect_url: link } = toolRefusal(answer);
   const words = said ? `the Business refused ${tool}: ${said.replace(/[.\s]+$/, '')}` : `the Business made no Turnstile widget (${tool} gave no site key)`;
   throw Object.assign(new Error(typeof link === 'string' && /^https:\/\//.test(link) ? `${words} (${link})` : words), { definiteRefusal: true, plain: true });
  }
  return answer.structuredContent;
 };
}

// What stands between this deploy and the widget, in one sentence a person or agent can act on.
function missingWidget(error, { business, again }) {
 if (error?.plain) return `${error.message}. Run ${again} again once it does.`;
 const diagnostic = deployDiagnostic(error);
 if (!business && (error?.status === 403 || diagnostic?.providerCodes?.includes(10000)))
  return `your Cloudflare API token cannot make Turnstile widgets. Add the account permission ${turnstilePermission} to it, then run ${again} again.`;
 return `making the widget failed (${diagnostic?.code ?? error?.message ?? 'unknown'}). Run ${again} again.`;
}

/** After a healthy deploy: the declared widget exists and the Worker holds its keys, or one line says the one thing
 * missing. The deploy itself stands either way; until the keys are set the seed's form refuses messages plainly. */
export async function deployTurnstile({ declaration, owner, state, env, store, again, businessConnection, addSecret }) {
 const need = turnstileNeed(declaration);
 if (!need) return undefined;
 const business = Boolean(process.env.RER_BUSINESS_GRANT);
 try {
  const result = await owner('turnstile', state ? ['--state', state] : [], env, { addSecret, ...(business ? { delegate: businessDelegate(businessConnection) } : {}) });
  if (result.status === 'created') store.report(`Form bot check: ${result.by === 'business' ? 'your Business made' : 'made'} a Cloudflare Turnstile widget for ${result.hosts.join(', ')} and set ${need.siteKey} and ${need.secret} on this Worker; its forms take messages now.`, { names: [need.siteKey, need.secret] });
  return { status: result.status };
 } catch (error) {
  const reason = missingWidget(error, { business, again });
  store.report(`Not done: the form bot check. ${reason[0].toUpperCase()}${reason.slice(1)} Until then this app's forms tell visitors they cannot take messages yet.`);
  return { status: 'missing', reason };
 }
}
