import type { CloudflareEmailBinding } from '../../../../modules/mail/index.mjs'
import { env } from 'cloudflare:workers'

export interface Bindings {
  DB: D1Database
  JOBS: Queue
  /** Built browser files; hosted deploys run the Worker first (staticAssetResponse). */
  ASSETS?: Fetcher
  /** Reference people files; only the people routes require it. */
  FILES?: R2Bucket
  RER_REVIEW_FIRST_RUN?: string
  RER_IMPORT_DOOR?: string
  RER_REVIEW_IMPORTS?: string
  OWNER_EMAIL: string
  SESSION_SECRET: string
  INSTALLATION_KEY?: string
  INSTALLATION_KEY_PREVIOUS?: string
  SETUP_TOKEN?: string
  AUTH_ORIGIN: string
  AUTH_LOCAL?: string
  RER_DEPLOY_SOURCE?: string
  RER_DEPLOY_FINGERPRINT?: string
  RER_DEPLOY_VERSION?: string
  RER_VERSION?: { id: string }
  RER_DEV_ORIGIN?: string
  /** Local runtimes only: the checkout's key gate and dev identity switch. Deploy refuses both. */
  RER_MODELS_SERVICE?: string
  RER_MODELS_KEY?: string
  RER_DEV_KEY?: string
  RER_DEV_IDENTITY?: string
  /** Demo runtimes only (`rer demo`): modules/demo's switch and the demo's end. Deploy refuses RER_DEMO. */
  RER_DEMO?: string
  RER_DEMO_EXPIRES?: string
  /** The signed owner claim's issuer, installation and public keys (JSON {kid: JWK}); set by a hosted demo's front or RER Managed. */
  RER_OWNER_CLAIM_ISSUER?: string
  RER_OWNER_CLAIM_INSTALLATION_ID?: string
  RER_OWNER_CLAIM_APP_ORIGIN?: string
  RER_OWNER_CLAIM_PUBLIC_KEYS?: string
  /** The pairing's secret (modules/owner-claim/owner-proof.mjs); `rer deploy --pair` sets it from the trust file. */
  RER_OWNER_PROOF_SECRET?: string
  /** Public P-256 JWKs by kid; set by whoever deploys this installation. Opens installer-issued agent grants. */
  RER_AGENT_INSTALLER_KEYS?: string
  /** Public Business settings verification ring and installation binding. */
  RER_BUSINESS_TRUST?: string
  RER_INSTALLATION_ID?: string
  RER_MANAGEMENT_ORIGIN?: string
  AUTH_ALLOW_LIST?: string
  AUTH_IP_LIMIT?: string
  AUTH_EMAIL_LIMIT?: string
  AUTH_REVIEW_ENABLED?: string
  AUTH_REVIEW_EMAIL?: string
  EMAIL?: CloudflareEmailBinding
  MAIL_FROM?: string
  MAIL_PROVIDER?: 'resend' | 'sendgrid' | 'cloudflare' | 'development' | 'rer'
  MAIL_API_KEY?: string
  MAIL_RELAY_URL?: string
  MAIL_ACCOUNT_ID?: string
  /** The linked Auth install's exact HTTPS issuer (the IDENTITY_PROVIDER answer). Empty: email links only. */
  IDENTITY_PROVIDER?: string
  OIDC_TRANSACTION_SECRET?: string
}

export function requestBindings(): Bindings {
  return requireBindings(env as unknown as Bindings)
}

export function requireBindings(bindings: Bindings): Bindings {
  if (bindings.RER_DEV_ORIGIN && bindings.AUTH_LOCAL === 'true') bindings = { ...bindings, AUTH_ORIGIN: bindings.RER_DEV_ORIGIN }
  const missing = [['DB', bindings.DB], ['JOBS', bindings.JOBS]]
    .filter(([, value]) => !value).map(([name]) => name)
  if (missing.length > 0) throw new Error(`Missing Worker bindings: ${missing.join(', ')}`)
  return bindings
}
