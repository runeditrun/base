// Whether a session shows that its person is there. The installation claim, `rer signin` and the owner key show
// only that somebody holds the deployment, and an agent can. Read from the store on every call, so the answer
// ends with the session, the owner, the Business link and the key that signed.
import { MEMBER_SIGNIN_ID } from '../owner-signin-grant.mjs';

export const OPEN_ACTION = 'owner:business-open';
export const openHash = sessionId => 'business-open:' + sessionId;

export function personProof({ store, authenticate, businessOpenProof }) {
  return async function provesPerson(request) {
    const session = await authenticate(request);
    if (!session) return false;
    if (session.kind === 'password') return true;
    const how = await store.first(`SELECT s.source_token_id AS link,b.claimed_at AS claimedAt,b.claim_id AS claimId,c.id AS openId,c.return_to AS signed
      FROM oa_sessions s LEFT JOIN oa_bootstrap b ON b.singleton=1 AND b.claim_id=s.operator_id
      LEFT JOIN oa_step_up_challenges c ON c.token_hash=? AND c.session_id=s.id AND c.action=?
        AND c.operator_id=s.operator_id AND c.operator_version=s.operator_version AND c.created_at=s.created_at
      WHERE s.id=?`, [openHash(session.id), OPEN_ACTION, session.id]);
    // The claim's own session began in the same write as the claim.
    if (!how || how.claimedAt === session.createdAt) return false;
    if (session.kind === 'oidc') return true;
    if (session.kind !== 'native') return false;
    if (how.link) return !how.link.startsWith(MEMBER_SIGNIN_ID);
    if (!how.signed || !how.claimId || session.operator.role !== 'owner' || !businessOpenProof) return false;
    return await businessOpenProof.verify(how.signed, { openId: how.openId, at: Math.floor(session.createdAt / 1000) }) !== null;
  };
}
