import { randomBytes, randomUUID } from 'node:crypto';
import { seconds, signJws } from '../modules/agent-door/conformance/crypto.mjs';
import { ownerSigninDigest } from '../modules/operator-auth/owner-signin-grant.mjs';
import { RerError } from './errors.mjs';

// The Business's side of an Open, against a disposable hosted installation: its one-time row in the tool's D1 and
// the two form posts the owner's browser makes. Verification only, with the keys that installation was made with.

const OPEN = 'auth/business-open', FINISH = 'auth/owner-signin';

/** Every cookie a response sets, as the next request sends them. */
export const cookiesOf = response => response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');

/** One Open for the claimed owner. `signed: false` leaves the Business's statement out; `claims` replaces members of it;
 * `approval` names the request to land on. `complete` sends the approval that the tool's own page carried on. */
export async function prepareBusinessOpen(hosted, { signer, ownerId, signed = true, claims = {}, binding = 'DB', approval }) {
 const db = await (await hosted.preparation()).database(binding);
 const id = `business_open:${randomUUID()}`, token = randomBytes(32).toString('base64url'), now = Date.now(), iat = seconds(now);
 await db.prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
  SELECT ?,?,o.id,o.version,?,?,?,? FROM oa_operators o JOIN oa_bootstrap b ON b.singleton=1 AND b.claim_id=o.id`)
  .bind(id, await ownerSigninDigest(token), now, now + 60_000, signer.issuer, hosted.origin).run();
 const { installationId = signer.installationId, ...others } = claims;
 const statement = signed ? { signed: await signJws(signer.privateKey, signer.kid, 'rer-business-open+jwt',
  { v: 1, iss: signer.issuer, aud: hosted.origin, installationId, sub: ownerId, jti: id, iat, exp: iat + 60, ...others }) } : {};
 const post = (path, origin, fields, cookie) => hosted.navigate(path, { body: new URLSearchParams(fields).toString(),
  headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) } });
 const named = value => value === undefined ? {} : { approval: value };
 // What the Business's own page posts to the tool.
 const form = { token, ...statement, ...named(approval) };
 return { id, form, begin: () => post(OPEN, signer.issuer, form),
  complete: (cookie, carried) => post(FINISH, hosted.origin, { businessOpen: id, ...statement, ...named(carried) }, cookie) };
}

/** The value of `approval` in the form a tool answers the first post with, or undefined without one. */
function carriedApproval(page) {
 const field = page.match(/<input\b[^>]*>/gi)?.find(tag => /\bname="approval"/i.test(tag));
 return field && /\bvalue="([^"]*)"/i.exec(field)?.[1];
}

/** An owner who just opened the tool from the Business: the cookies, and where the tool sends the browser. */
export async function businessOpenLanding(hosted, options) {
 const open = await prepareBusinessOpen(hosted, options), page = await open.begin(), form = await page.text();
 const done = page.status === 200 ? await open.complete(cookiesOf(page), carriedApproval(form)) : page;
 if (done !== page) await done.body?.cancel();
 if (done.status !== 303) throw new RerError('business_open_failed', `The owner's Open from the Business returned HTTP ${done.status}.`, 1);
 return { cookie: cookiesOf(done), location: done.headers.get('location') };
}

/** The cookies of an owner who just opened the tool from the Business. */
export const businessOpenSession = async (hosted, options) => (await businessOpenLanding(hosted, options)).cookie;

/** How an installation takes a signed Open, or null for one that asks for none: `binding` is the database it is written
 * to, `approvals` whether the tool says it lands on the request an Open names. */
export async function signedOpenOffer(hosted) {
 const response = await hosted.fetch(OPEN, { method: 'HEAD' });
 await response.body?.cancel();
 if (response.status !== 204 || response.headers.get('rer-business-open-signed') !== '1') return null;
 const approvals = response.headers.get('rer-business-open-approval') === '1';
 for (const binding of hosted.databases) {
  const { n } = await (await hosted.database(binding)).prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('oa_business_opens','oa_operators','oa_bootstrap')").first();
  if (n === 3) return { binding, approvals };
 }
 return null;
}
