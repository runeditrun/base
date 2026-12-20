import type { Pairing } from './pairing.ts'
// @ts-ignore The server-only operator-auth Web Crypto implementation.
import { digest, keyedHash, seal, unseal } from '../operator-auth/identity/oidc/crypto.mjs'

const purpose = 'rer-specialist-event-key-v1'

async function lookup({ db, sessionSecret }: Pairing) {
  // This lookup tag cannot unwrap the ciphertext. Overlapping deployments may
  // read the same DB without replacing a key belonging to another generation.
  const generation = await keyedHash(sessionSecret, purpose, 'generation')
  const read = (id: string) => db.prepare('SELECT sealed_key FROM rer_specialist_event_key WHERE generation=?').bind(id).first<string>('sealed_key')
  return { generation, read, stored: await read(generation) }
}

/** A receipt must not create a signer. Check continuity without decrypting
 * private material on every operation. Only the receipt writer opens it. */
export async function existingEventKey(pairing: Pairing) {
  const { stored } = await lookup(pairing)
  if (!stored) return null
  return {
    fingerprint: await digest(stored) as string,
    async open(): Promise<JsonWebKey> {
      return unseal(await keyedHash(pairing.sessionSecret, purpose, 'at-rest'), purpose, stored)
    },
  }
}

export async function eventKey(pairing: Pairing): Promise<JsonWebKey> {
  const { db, sessionSecret } = pairing
  const wrapping = await keyedHash(sessionSecret, purpose, 'at-rest')
  const { generation, read, stored } = await lookup(pairing)
  if (stored) return unseal(wrapping, purpose, stored)

  // A pre-release singleton has no generation tag. Adopt it only after its
  // ciphertext authenticates. Preserve it for its owning generation otherwise.
  let wrapped = await read('legacy')
  if (wrapped) {
    try { await unseal(wrapping, purpose, wrapped) }
    catch { wrapped = null }
  }
  if (wrapped) {
    await db.prepare("UPDATE rer_specialist_event_key SET generation=? WHERE generation='legacy' AND sealed_key=?")
      .bind(generation, wrapped).run()
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    const sealed = await seal(wrapping, purpose, await crypto.subtle.exportKey('jwk', pair.privateKey))
    await db.prepare('INSERT INTO rer_specialist_event_key(generation,sealed_key) VALUES(?,?) ON CONFLICT DO NOTHING')
      .bind(generation, sealed).run()
  }
  const winner = await read(generation)
  if (!winner) throw Error('Specialist event key unavailable')
  return unseal(wrapping, purpose, winner)
}
