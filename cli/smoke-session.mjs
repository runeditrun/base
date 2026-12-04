import { mintSignin } from './signin.mjs';
import { localSmokeSignin } from '../modules/deploy-kit/member-signin.mjs';
import { SMOKE_AS, shutSmokeAccount } from '../modules/deploy-kit/smoke-account.mjs';

// The session a smoke's signed-in steps run as: rer smoke's own account
// (smoke@rer.invalid, an admin, never the owner; modules/deploy-kit/smoke-account.mjs),
// which rer opens for the run with the Cloudflare credentials that deployed the
// environment and closes after it. The one-time link is redeemed at once at the
// deployment's own /auth/confirm on the origin the smoke checks, and is never printed or
// saved. A failed mint closes the account itself; a failed redemption closes it here;
// either way the error carries smokeClosed, whether that close was confirmed.
// close() signs out through /auth/signout, then sets the account inactive with its
// sessions and unused links revoked, and returns { closed, note }.
export async function smokeSession(project, options, origin, { fetch = globalThis.fetch, notice = () => {}, local } = {}) {
 const quiet = { human() {} };
 const browser = { origin, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' };
 // Another rer command can hold this checkout's deployment record for a while (a deploy, a sign-in):
 // the close waits up to 120 s for it before it gives up.
 const shut = async () => {
  if (local) {
   try { return await shutSmokeAccount({ rows: local.rows, clock: Date.now }); }
   catch { return { closed: false, note: 'could not close the local smoke account' }; }
  }
  let waited = false;
  for (const deadline = Date.now() + 120000; ;) {
   try { return (await mintSignin(project, { ...options, json: true }, quiet, { fetch, close: true })); }
   catch (error) {
    if (/owner-state-locked/.test(String(error?.message)) && Date.now() < deadline) {
     if (!waited) notice('Waiting up to 120 s for another rer command on this checkout\'s deployment record, to close rer smoke\'s account.');
     waited = true;
     await new Promise(resolve => setTimeout(resolve, 5000));
     continue;
    }
    return { closed: false, note: `the account could NOT be set inactive (${String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 200)})` };
   }
  }
 };
 const minted = local ? await localSmokeSignin({ ...local, origin, fetch }) : await mintSignin(project, { ...options, as: SMOKE_AS, json: true }, quiet, { fetch, origin });
 let cookie;
 try {
  const link = new URL(minted.link);
  if (link.origin !== origin || link.pathname !== '/auth/confirm') throw new Error(`the sign-in link names ${link.origin}${link.pathname}, not ${origin}/auth/confirm`);
  let response;
  try {
   response = await fetch(new URL('/auth/confirm', origin), { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', accept: 'application/json', ...browser }, body: JSON.stringify({ token: link.searchParams.get('token') }) });
  } catch { throw new Error(`${origin}/auth/confirm did not answer the sign-in`); }
  await response.body?.cancel().catch(() => {});
  cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).filter(pair => /=./.test(pair)).join('; ');
  if (response.status !== 303 || !cookie) throw new Error(`/auth/confirm answered HTTP ${response.status} without a session`);
 } catch (error) {
  // The account was opened for this run: it does not stay open because the sign-in failed.
  const { closed, note } = await shut();
  error.message = `${error.message}; ${note}`;
  error.smokeClosed = closed;
  throw error;
 }
 return {
  cookie, member: minted.email, role: minted.role, created: minted.created, reopened: minted.reopened, wasActive: minted.wasActive,
  async close() {
   let out;
   try {
    const answer = await fetch(new URL('/auth/signout', origin), { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000),
     headers: { 'content-type': 'application/json', accept: 'application/json', cookie, ...browser }, body: '{}' });
    await answer.body?.cancel().catch(() => {});
    out = answer.status >= 200 && answer.status < 300 ? 'signed out' : `sign-out answered HTTP ${answer.status}`;
   } catch { out = 'sign-out did not answer'; }
   const { closed, note } = await shut();
   return { closed, note: `${out}; ${note}` };
  },
 };
}
