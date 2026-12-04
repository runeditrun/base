import type { Pairing } from './pairing.ts'
// @ts-ignore The server-only operator-auth Web Crypto implementation.
import { keyedHash, seal, unseal } from '../operator-auth/identity/oidc/crypto.mjs'

export async function eventKey({ db, sessionSecret }: Pairing): Promise<JsonWebKey> {
  const purpose = 'rer-specialist-event-key-v1'
  const wrapping = await keyedHash(sessionSecret, purpose, 'at-rest')
  const read = () => db.prepare('SELECT specialist_event_key FROM bs_settings WHERE singleton=1 AND stopped=0').first<string>('specialist_event_key')
  let stored = await read()
  if (!stored) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    const wrapped = await seal(wrapping, purpose, await crypto.subtle.exportKey('jwk', pair.privateKey))
    await db.prepare('UPDATE bs_settings SET specialist_event_key=? WHERE singleton=1 AND stopped=0 AND specialist_event_key IS NULL').bind(wrapped).run()
    stored = await read() // Concurrent first deliveries and challenges use the persisted winner.
  }
  if (!stored) throw Error('Specialist event key unavailable')
  return unseal(wrapping, purpose, stored)
}
