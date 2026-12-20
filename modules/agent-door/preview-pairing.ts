import { existingEventKey } from '../specialist-events/key.ts'
import { livePairing, pairingArgs } from '../specialist-events/pairing.ts'
// @ts-ignore Server-only operator-auth Web Crypto primitives.
import { digest, encode, utf8 } from '../operator-auth/identity/oidc/crypto.mjs'
import { businessRunning } from './business-state.ts'
import { canonical } from './policy/document.ts'
import type { PreviewBinding, Runtime } from './types.ts'

export const hash = (value: unknown): Promise<string> => digest(canonical(value))

/** Both protected headers have already passed verifyJws. Pairing kids are ASCII. */
export function signingKids(policy: string, revision: unknown): string[] {
  const kid = (token: string) => JSON.parse(atob(token.split('.')[0]!.replaceAll('-', '+').replaceAll('_', '/'))).kid
  return [...new Set([kid(policy), ...(typeof revision === 'string' ? [kid(revision)] : [])])]
}

export function separateKey(rt: Runtime, binding: PreviewBinding) {
  return [rt.options.trust?.publicKeys, rt.options.installer?.keys].every(ring => !ring ||
    !Object.hasOwn(ring, binding.kid) && !Object.values(ring).some(key => key.x === binding.publicJwk.x && key.y === binding.publicJwk.y))
}

/** Check the live owner and settings, including revocation of *each* signing kid.
 * A relay, a still-configured ring or an old settings mapping alone proves nothing. */
export async function previewPairing(rt: Runtime, policy: Record<string, unknown>, owner: string, binding: PreviewBinding | null, kids: string[], stored?: string) {
  const { db, preview, trust, origin, people } = rt.options
  if (!preview || !trust || preview.pairing.db !== db || !kids.length || !await businessRunning(people)) return null
  const { pairing } = preview
  const { claim } = pairing
  const installation = await preview.verifiedInstallation()
  if (!installation || !Number.isSafeInteger(installation.verifiedAt) || installation.verifiedAt <= 0 ||
      installation.verifiedAt > Number(policy.iat) * 1000 || installation.business !== policy.business ||
      origin !== policy.aud || [installation, claim, trust].some(scope =>
        scope.issuer !== policy.iss || scope.appOrigin !== policy.aud || scope.installationId !== policy.sub) ||
      canonical(claim.publicKeys) !== canonical(trust.publicKeys) || kids.some(kid => !Object.hasOwn(claim.publicKeys, kid))) return null
  const person = await people.sponsor({ sub: owner })
  if (!person?.active || person.id !== installation.nativeOwnerId || person.role !== 'owner' || person.email !== claim.expectedEmail) return null
  const signer = await existingEventKey(pairing)
  if (!signer || binding && !separateKey(rt, binding)) return null
  // For use and receipt delivery, take the final policy, pause, owner, Stop
  // and revocation checks in the same database snapshot.
  const version = await db.prepare(`SELECT o.version FROM oa_operators o, bs_settings s
    WHERE s.singleton=1 AND s.owner_id=? AND json_extract(s.document,'$.owner_id')=s.owner_id
      AND o.id=? AND o.email=? COLLATE NOCASE AND o.role='owner' AND o.status='active'
      AND ?=(${livePairing})
      AND (? OR EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=0 AND envelope=?))
      AND NOT EXISTS(SELECT 1 FROM ik_door_revoked_keys WHERE installation_id=? AND kid IN (SELECT value FROM json_each(?)))`)
    .bind(owner, person.id, person.email, policy.business, ...pairingArgs(pairing, kids), Number(stored === undefined), stored ?? null, pairing.doorKey, JSON.stringify(kids))
    .first<number>('version')
  if (version === null) return null
  const fingerprint = await hash([installation.verifiedAt, person.id, version, claim, pairing.doorKey, signer.fingerprint])
  return {
    fingerprint, nativeOwnerId: person.id,
    async sign(token: string, body: string): Promise<string> {
      const jwk = await signer.open()
      if (binding && binding.publicJwk.x === jwk.x && binding.publicJwk.y === jwk.y) throw Error('Preview signer must be separate')
      const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
      const message = `rer-agent-policy-adoption/1\n${await digest(token)}\n${body}`
      return encode(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8.encode(message)))
    },
  }
}
