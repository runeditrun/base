import { OWNER_SIGNIN_PATH } from '../modules/operator-auth/owner-signin-grant.mjs';

export async function withReceiptOwnerSession({ signin, origin, fetch, signal, addSecret, report }, work) {
 if (!signin) throw Error('The deploy hook must supply its native owner sign-in for this installation.');
 const issued = await signin(), link = new URL(issued.link), token = link.searchParams.get('token');
 if (link.origin !== origin || link.pathname !== OWNER_SIGNIN_PATH || link.username || link.password || !token)
  throw Error('The installer sign-in does not belong to this deployment.');
 addSecret(token);
 const response = await fetch(new URL(OWNER_SIGNIN_PATH, origin), { method: 'POST', redirect: 'manual', signal,
  headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
 try {
  const cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
  if (response.status !== 303 || !cookie || response.redirected) throw Error('The installer sign-in was refused.');
  addSecret(cookie);
  return await work(cookie);
 } finally {
  await retireOwnerClaimSession(fetch, response, origin, report);
  await response.body?.cancel();
 }
}

// Nested deploy/hook observers can see the same response. Retire its credential
// once, after the hook has finished using it. A sign-out the application does
// not answer with 204 stops nothing: the claim, its record and the setup token's
// removal still finish, so a deploy never ends between claimed and token-retired.
// The run says once which session is left and why; there is nothing to run again.
const retirements = new WeakMap();
export function retireOwnerClaimSession(fetch, response, origin, report) {
 const cookies = response.headers.getSetCookie().map(cookie => cookie.split(';', 1)[0]);
 if (!cookies.length) return;
 if (!retirements.has(response)) retirements.set(response, signOut(fetch, origin, cookies.join('; ')).then(refused => { if (refused) report?.(leftSession(origin, refused)); }));
 return retirements.get(response);
}

async function signOut(fetch, origin, cookie) {
 let response;
 try {
  response = await fetch(new URL('/auth/signout', origin), {
   method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(30000),
   headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie }, body: '{}',
  });
  const signedOut = response.status === 204 && !response.redirected;
  await response.body?.cancel().catch(() => {});
  if (signedOut) return;
 } catch {}
 return response ? `returned HTTP ${response.status}` : 'did not answer';
}

const leftSession = (origin, refused) => `${origin} did not sign out the session its owner claim issued: POST /auth/signout ${refused}, where Base's sign-out route answers 204. The deploy goes on: only this run held that session, and it ends at the application's own session expiry. Nothing needs running for this session.`;
