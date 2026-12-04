import type { Bindings } from './bindings.server'

/** The Business trust a paired deploy carries, or null on an unpaired one (no RER_OWNER_CLAIM_PUBLIC_KEYS). */
export function businessTrust(env: Bindings) {
  if (!env.RER_OWNER_CLAIM_PUBLIC_KEYS) return null
  return { issuer: env.RER_OWNER_CLAIM_ISSUER ?? '', installationId: env.RER_OWNER_CLAIM_INSTALLATION_ID ?? '',
    appOrigin: env.AUTH_ORIGIN, expectedEmail: env.OWNER_EMAIL, publicKeys: JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS) }
}
