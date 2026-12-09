import { rerInvocation, shared } from './shared.mjs';
import { declarationFor } from './deploy-command.mjs';
import { deployEnvironment } from './deploy-inputs.mjs';
import { ownerMailboxInput } from './deploy-signin-inputs.mjs';
import { deployedTarget } from './deployed-target.mjs';
import { invalid, missing, refuse, RerError } from './errors.mjs';
import { normalizeEmail } from '../modules/operator-auth/policy.mjs';
import { mailOffSignInCommand } from './production-mail.mjs';

// The sign-in mail door Base's operator-auth serves. A seed with another door names
// its path in the adapter as ownerSignInMailPath; the request is always JSON {email}.
const DEFAULT_PATH = '/auth/owner-magic-link';

// rer signin --mail: ask the deployed tool, through its own sign-in door, for the
// owner's sign-in mail, as the owner's browser on that tool would, and print the
// tool's answer. rer sends no mail and holds no mail credential; the tool decides.
export async function signinMailCommand(project, options, out, { fetch = globalThis.fetch } = {}) {
 if (project.profile !== 'first-party' || typeof project.adapter?.deploy !== 'function') throw refuse(`${rerInvocation()} signin --mail needs a seed with an owner-account deploy declaration.`);
 const { root, adapter } = project, environment = options.environment ?? 'production';
 const again = `${rerInvocation()} signin --mail${environment === 'production' ? '' : ` --environment ${environment}`}${(options.envFiles ?? []).map(file => ` --env-file ${file}`).join('')}`;
 const door = mailDoor(adapter.ownerSignInMailPath);
 if (new URL(door, 'https://signin.invalid').pathname === '/auth/magic-link' || door === adapter.signInMailPath && door !== DEFAULT_PATH)
  throw invalid('Declare a dedicated owner-only mail endpoint as ownerSignInMailPath. The ordinary magic-link endpoint accepts member requests.');
 const { value: declaration } = await declarationFor(root, adapter, options);
 const { origin } = await deployedTarget(root, options, declaration, environment, 'signin --mail');
 const setupManifest = project.setupManifest ?? (adapter.setup ? (await (await shared('setup-manifest.mjs')).loadInstallerSeed(root, adapter)).manifest : undefined);
 const email = await ownerEmail(root, options, declaration, setupManifest, adapter, again);
 const url = new URL(door, origin);
 if (!options.json) out.human(`Asking ${origin} for the owner's sign-in mail to ${email} (POST ${door}).`);
 let response;
 try {
  response = await fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(30000),
   // The tool's own page would send this request from its origin: same-origin browser headers, JSON body.
   headers: { 'content-type': 'application/json', accept: 'application/json', origin, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' },
   body: JSON.stringify({ email }) });
 } catch (error) {
  throw new RerError('command_failed', `${origin} did not answer the sign-in mail request (${error?.name === 'TimeoutError' ? 'timed out after 30 s' : 'network failure'}). Nothing is known to be sent; run ${again} again.`, 1);
 }
 const words = await toolWords(response);
 const answer = `${origin} answered ${response.status}${words ? `: ${words}` : ''}`;
 if (response.status >= 200 && response.status < 300) {
  if (!options.json) out.human(`${answer}\nThe tool accepted the request. It mails a sign-in link, through its own mail settings, only when ${email} is its owner's address: the answer is the same for any other address.`);
  return { origin, path: door, owner: email, status: response.status, answer: words };
 }
 const offline = mailOffSignInCommand(adapter);
 throw new RerError('tool_refused', `${answer}\nThe tool refused the sign-in mail.${offline ? ` To sign in without mail, run ${offline.replace(/^rer /, () => `${rerInvocation()} `)}.` : ''}`, 1, { status: response.status, answer: words });
}

function mailDoor(path = DEFAULT_PATH) {
 if (typeof path !== 'string' || path.length > 2048 || !path.startsWith('/') || path.startsWith('//') || /[?#\\\s\u0000-\u001f\u007f-\u009f]/u.test(path)) throw invalid(`The adapter ownerSignInMailPath must be a same-origin path such as /auth/owner-magic-link. Correct the seed declaration, then run ${rerInvocation()} signin --mail again.`);
 return path;
}

// The owner's address as the deploy reads it, under the name the seed declares
// (its owner-claim field, else its installer's email input, else OWNER_EMAIL):
// the environment or an --env-file, and for an owner-claim field the checkout's
// saved owner setting. Normalized as the tool's own sign-in normalizes it.
async function ownerEmail(root, options, declaration, setupManifest, adapter, again) {
 const { env } = await deployEnvironment({ root, options: { ...options, dryRun: true }, declaration, setupManifest, adapter, settings: adapter.hooks?.secrets ?? adapter.settings, localOnlyKeys: adapter.localOnlyKeys ?? [] });
 const { name, email: address } = ownerMailboxInput({ setupManifest, adapter }, declaration, env);
 if (!address?.trim()) throw missing(`${rerInvocation()} signin --mail asks for ${name}'s sign-in mail: set ${name} in the environment or an --env-file (the one that deployed this environment), then run ${again}.`);
 try { return normalizeEmail(address); }
 catch { throw invalid(`${name} is not a mailbox address. Correct it, then run ${again}.`); }
}

// The tool's own words, as plain text: a JSON answer's message/error/status, else its text.
async function toolWords(response) {
 const text = await capped(response, 64 * 1024);
 const location = response.headers.get('location');
 let words = text;
 try {
  const body = JSON.parse(text);
  if (body && typeof body === 'object' && !Array.isArray(body)) words = ['message', 'error', 'status'].map(key => body[key]).filter(value => typeof value === 'string' && value).join(' · ') || JSON.stringify(body);
 } catch {
  if (/^\s*</.test(text)) words = (/<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1] ?? '').trim() || '(an HTML page)';
 }
 words = plain(words).replace(/\s+/g, ' ').trim().slice(0, 500);
 return [words, location ? `(Location: ${plain(location.slice(0, 300))})` : ''].filter(Boolean).join(' ');
}

// Control and format characters (escape sequences, bidi overrides) never reach the terminal.
const plain = text => text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ');

// At most `limit` bytes of the body: the rest is never read.
async function capped(response, limit) {
 const reader = response.body?.getReader(), chunks = [];
 let size = 0;
 try {
  while (reader && size < limit) {
   const { done, value } = await reader.read();
   if (done) break;
   chunks.push(value); size += value.byteLength;
  }
 } catch { /* What arrived before a broken body is still the tool's answer. */ }
 finally { reader?.cancel().catch(() => {}); }
 return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, limit));
}
