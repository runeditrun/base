// Whether a session shows that its person is there. The installation claim, `rer signin` and the owner key show
// only that somebody holds the deployment, and an agent can. Read again on every call, so the answer ends with
// the session, the owner, the Business link and the key that signed.
import { MEMBER_SIGNIN_ID } from '../owner-signin-grant.mjs';
import { openFrom } from './open-cookie.mjs';

export function personProof({ store, sessions, businessOpenProof }) {
  return async function provesPerson(request) {
    const session = await sessions.authenticate(request);
    if (!session) return false;
    if (session.kind === 'password') return true;
    const how = await store.first(`SELECT s.source_token_id AS link,b.claimed_at AS claimedAt,b.claim_id AS claimId
      FROM oa_sessions s LEFT JOIN oa_bootstrap b ON b.singleton=1 AND b.claim_id=s.operator_id WHERE s.id=?`, [session.id]);
    // The claim's own session began in the same write as the claim.
    if (!how || how.claimedAt === session.createdAt) return false;
    if (session.kind === 'oidc') return true;
    if (session.kind !== 'native') return false;
    if (how.link) return !how.link.startsWith(MEMBER_SIGNIN_ID);
    if (!how.claimId || session.operator.role !== 'owner' || !businessOpenProof) return false;
    const open = await openFrom(sessions, request, session);
    return !!open && await businessOpenProof.verify(open.signed, { openId: open.openId, at: Math.floor(session.createdAt / 1000) }) !== null;
  };
}
