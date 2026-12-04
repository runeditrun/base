import { randomUUID, webcrypto } from 'node:crypto';
import { signJws } from '../../modules/agent-door/conformance/crypto.mjs';
import { authenticate } from '../../modules/agent-door/credentials.ts';

// Model the signed Platform claims; admit requests using the actual seed verifier.
export async function seedVerifier(issuer, installationId, business) {
 const ring = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign','verify']);
 const publicKeys = { fixture: await webcrypto.subtle.exportKey('jwk', ring.publicKey) };
 const owner = { id: 'native-owner', email: 'owner@example.invalid', active: true };
 const people = { sponsor: async ({ sub }) => sub === 'business-owner' ? owner : null, businessStopped: async () => false };
 return {
  async sign(request, seconds, signedId) {
   const iat = Math.floor(Date.now() / 1000), exp = iat + seconds, jti = randomUUID();
   const claims = { iss: issuer, aud: request.resource, sub: 'business-owner', email: owner.email, business, seed: request.seed,
    act: { sub: 'exe_1', name: 'Set-up agent' }, client_id: 'rer-business', scope: request.scopes.join(' '),
    installation_id: signedId ?? installationId, consent: request.consent_id, iat, exp, jti };
   return { access_token: await signJws(ring.privateKey, 'fixture', 'at+jwt', claims), token_type: 'Bearer',
    expires_in: seconds, expires_at: new Date(exp * 1000).toISOString(), token_id: jti };
  },
  verify(resource, authorization) {
   const origin = new URL(resource).origin;
   return authenticate({ origin, trust: { issuer, installationId, appOrigin: origin, publicKeys }, people },
    new Request(resource, { headers: { authorization } }), business);
  },
 };
}
