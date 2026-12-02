import { mintSignin } from './signin.mjs';
import { SMOKE_AS } from '../modules/deploy-kit/member-signin.mjs';

// The session a smoke's signed-in steps run as: rer smoke's own account
// (smoke@rer.invalid, an admin, never the owner), which rer opens for the run with
// the Cloudflare credentials that deployed the environment and closes after it.
// The one-time link is redeemed at once through the tool's own /auth/confirm and is
// never printed or saved. close() signs out through /auth/signout, then sets the
// account inactive with its sessions and unused links revoked.
export async function smokeSession(project, options, origin, { fetch = globalThis.fetch } = {}) {
 const quiet = { human() {} };
 const browser = { origin, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' };
 const shut = async () => {
  try { return (await mintSignin(project, { ...options, json: true }, quiet, { fetch, close: true })).closed ? 'the account is inactive again' : 'no active smoke account was found to close'; }
  catch (error) { return `the account could NOT be set inactive (${String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 200)})`; }
 };
 const minted = await mintSignin(project, { ...options, as: SMOKE_AS, json: true }, quiet, { fetch });
 let cookie;
 try {
  const link = new URL(minted.link);
  if (link.origin !== origin) throw new Error(`the sign-in link names ${link.origin}, not the deployed origin ${origin}`);
  let response;
  try {
   response = await fetch(new URL(link.pathname, origin), { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', accept: 'application/json', ...browser }, body: JSON.stringify({ token: link.searchParams.get('token') }) });
  } catch { throw new Error(`${origin}${link.pathname} did not answer the sign-in`); }
  await response.body?.cancel().catch(() => {});
  cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).filter(pair => /=./.test(pair)).join('; ');
  if (response.status !== 303 || !cookie) throw new Error(`${link.pathname} answered HTTP ${response.status} without a session`);
 } catch (error) {
  // The account was opened for this run: it does not stay open because the sign-in failed.
  error.message = `${error.message}; ${await shut()}`;
  throw error;
 }
 return {
  cookie, member: minted.email, role: minted.role, created: minted.created, reopened: minted.reopened,
  async close() {
   let out;
   try {
    const answer = await fetch(new URL('/auth/signout', origin), { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000),
     headers: { 'content-type': 'application/json', accept: 'application/json', cookie, ...browser }, body: '{}' });
    await answer.body?.cancel().catch(() => {});
    out = answer.status >= 200 && answer.status < 300 ? 'signed out' : `sign-out answered HTTP ${answer.status}`;
   } catch { out = 'sign-out did not answer'; }
   return `${out}; ${await shut()}`;
  },
 };
}
