import { randomUUID, verify } from 'node:crypto';
import { assert, hash, stable } from './validation.mjs';

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const keyId = key => {
  assert(key?.type === 'public' && key.asymmetricKeyType === 'ed25519', 'held-trust-root-required');
  return hash(key.export({type:'spki',format:'der'}));
};

// Trust roots come from the controller, never from the artifact or a reply.
// Each signature covers one particular challenge. No grants go into the journal.
export function heldAuthority(maintenance, identity, activate, signal) {
  const {holdKey, activationKey, attest, authorize, evidence} = maintenance ?? {};
  const roots = {hold:keyId(holdKey), activation:keyId(activationKey)};
  assert(roots.hold !== roots.activation && typeof attest === 'function' &&
    (!activate || typeof authorize === 'function'), 'held-authority-required');
  const {operation, installation, snapshot, fence, recovery, schemas} = structuredClone(evidence ?? {});
  assert([operation,installation].every(id => typeof id === 'string' && /^[\w.:-]{1,128}$/.test(id)) &&
    [snapshot,fence,recovery].every(digest) && Array.isArray(schemas) &&
    schemas.length === identity.end - identity.start + 1 && schemas.every(digest), 'held-evidence-required');
  const scope = {operation, installation, snapshot, fence, recovery, schemas, roots, ...identity};
  const binding = hash(scope);

  async function check(step, progress) {
    signal?.throwIfAborted();
    const challenge = {protocol:'rer-owner-held-v1', scope, mode:activate ? 'activate' : 'hold',
      step, progress:structuredClone(progress), nonce:randomUUID(), issued:Date.now()};
    const proof = await attest(structuredClone(challenge), signal);
    const valid = (key, body, signature) => typeof signature === 'string' &&
      verify(null, Buffer.from(stable(body)), key, Buffer.from(signature,'base64url'));
    const {expires, signature} = proof ?? {};
    const statement = {challenge, expires, held:true, snapshotVerified:true, excluded:true,
      oldWritersFenced:true, nonServingUpload:true, settled:step !== 'poll-migration', recovery};
    assert(Number.isSafeInteger(expires) && expires <= challenge.issued + 30000 &&
      stable(proof) === stable({...statement,signature}) && valid(holdKey, statement, signature), 'unverified-deployment-hold');
    const fresh = () => {
      signal?.throwIfAborted();
      const now = Date.now();
      assert(now >= challenge.issued && now < expires, 'stale-deployment-hold');
    };
    fresh();
    if (activate) {
      const approval = {statement, action:'activate'};
      assert(valid(activationKey, approval, await authorize(structuredClone(approval), signal)), 'unauthorized-held-activation');
      fresh();
    }
    return fresh;
  }
  return {operation, installation, binding, schemas, check, evidence:{operation, installation, snapshot, fence, recovery, schemas}};
}
