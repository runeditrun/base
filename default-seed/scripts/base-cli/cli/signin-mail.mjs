import { rerInvocation } from '../onboarding/rer-invocation.mjs';
import { declarationFor } from './deploy-command.mjs';
import { deployEnvironment } from './deploy-inputs.mjs';
import { deploymentRecord } from './deployment-record.mjs';
import { contained } from './project.mjs';
import { invalid, missing, refuse, RerError } from './errors.mjs';
import { normalizeEmail } from '../modules/operator-auth/policy.mjs';
import { mailOffSignInCommand } from './production-mail.mjs';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';
import { join } from 'node:path';

// The sign-in mail door Base's operator-auth serves. A seed with another door names
// its path in the adapter as signInMailPath; the request is always JSON {email}.
const DEFAULT_PATH = '/auth/magic-link';

// rer signin --mail: ask the deployed tool, through its own sign-in door, for the
// owner's sign-in mail, as the owner's browser on that tool would, and print the
// tool's answer. rer sends no mail and holds no mail credential; the tool decides.
export async function signinMailCommand(project, options, out, { fetch = globalThis.fetch } = {}) {
 if (project.profile !== 'first-party' || typeof project.adapter?.deploy !== 'function') throw refuse(`${rerInvocation()} signin --mail needs a seed with an owner-account deploy declaration.`);
 const { root, adapter, setupManifest } = project, environment = options.environment ?? 'production';
 const again = `${rerInvocation()} signin --mail${environment === 'production' ? '' : ` --environment ${environment}`}${options.envFile ? ` --env-file ${options.envFile}` : ''}`;
 const door = mailDoor(adapter.signInMailPath);
 const { value: declaration } = await declarationFor(root, adapter);
 const origin = await deployedOrigin(root, options, declaration, environment);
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
 if (typeof path !== 'string' || path.length > 2048 || !path.startsWith('/') || path.startsWith('//') || /[?#\\\s\u0000-\u001f\u007f-\u009f]/u.test(path)) throw invalid(`The adapter signInMailPath must be a same-origin path such as /auth/magic-link. Correct the seed declaration, then run ${rerInvocation()} signin --mail again.`);
 return path;
}

// Where the deployed tool answers: the public origin the deploy configured for it
// (declaration originVar), else the origin rer recorded when it deployed.
async function deployedOrigin(root, options, declaration, environment) {
 const state = await deploymentRecord(root, { ...options, verb: 'signin' });
 const path = await contained(root, state ?? join('.rer', 'deploy', `${environment}.json`));
 let record;
 try { record = JSON.parse(await regularBytes(path, 4 * 1024 * 1024)); } catch { record = undefined; }
 if (record?.kind !== 'rer-deploy-owner-state' || record.environment !== environment || (declaration.project !== undefined && record.project !== declaration.project)) throw refuse(`The ${environment} deployment record in this checkout is not one rer can read. Run ${rerInvocation()} signin --mail from the checkout that deployed it.`);
 if (!record.receipt) throw refuse(`This checkout has no completed rer deployment of the ${environment} environment. Run ${rerInvocation()} deploy${environment === 'production' ? '' : ` --environment ${environment}`} first.`);
 const configured = typeof declaration.originVar === 'string' ? record.receipt.config?.vars?.[declaration.originVar] : undefined;
 for (const candidate of [configured, record.receipt.origin]) {
  const origin = httpsOrigin(candidate);
  if (origin) return origin;
 }
 throw refuse(`The ${environment} deployment record names no HTTPS address for the tool. Run ${rerInvocation()} deploy${environment === 'production' ? '' : ` --environment ${environment}`} again to record it.`);
}

function httpsOrigin(value) {
 if (typeof value !== 'string') return undefined;
 try {
  const url = new URL(value);
  // A deployment answers on HTTPS; a loopback address is a local stand-in for one.
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return (url.protocol === 'https:' || loopback) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash ? url.origin : undefined;
 } catch { return undefined; }
}

// The owner's address as the deploy reads it, under the name the seed declares
// (its owner-claim field, else its installer's email input, else OWNER_EMAIL):
// the environment or an --env-file, and for an owner-claim field the checkout's
// saved owner setting. Normalized as the tool's own sign-in normalizes it.
async function ownerEmail(root, options, declaration, setupManifest, adapter, again) {
 const { env } = await deployEnvironment({ root, options: { ...options, dryRun: true }, declaration, setupManifest, settings: adapter.hooks?.secrets ?? adapter.settings, localOnlyKeys: adapter.localOnlyKeys ?? [] });
 const binding = setupManifest?.steps?.find(step => step.type === 'owner-claim')?.emailField ?? adapter.input?.names?.email ?? 'OWNER_EMAIL';
 const name = (Array.isArray(declaration.secrets) ? declaration.secrets : []).find(item => item?.binding === binding)?.environment ?? binding;
 if (!env[name]?.trim()) throw missing(`${rerInvocation()} signin --mail asks for ${name}'s sign-in mail: set ${name} in the environment or an --env-file (the one that deployed this environment), then run ${again}.`);
 try { return normalizeEmail(env[name]); }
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
