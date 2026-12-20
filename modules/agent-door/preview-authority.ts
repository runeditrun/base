import { error } from './errors.ts'
import { hash, previewPairing, separateKey, signingKids } from './preview-pairing.ts'
import type { PreviewAction, PreviewAuthority, PreviewBinding, Runtime } from './types.ts'

type Envelope = Record<string, unknown>
type Claim = { v: 1; generation: number; owner_id: string; binding: PreviewBinding | null }
// Local metadata only. Never accepted from the wire or included in the policy event.
type Ledger = { generation: number; identity: string; enrollment?: { fingerprint: string; kids: string[] } }
const identityOf = (policy: Envelope) => hash([policy.iss, policy.aud, policy.sub, policy.business, policy.preview_authority])
const record = (v: unknown): v is Envelope => !!v && typeof v === 'object' && !Array.isArray(v)
const exact = (v: Envelope, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v && !/[\x00-\x1f\x7f]/.test(v)
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0
const coordinate = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(v)
const fresh = (policy: Envelope, now: number) => Number.isSafeInteger(policy.iat) && Number.isSafeInteger(policy.exp) &&
  Number(policy.iat) >= 0 && Number(policy.iat) <= now / 1000 && now / 1000 < Number(policy.exp) && Number(policy.exp) - Number(policy.iat) <= 900

async function validBinding(value: unknown) {
  if (value === null) return true
  if (!record(value) || !exact(value, ['issuer', 'kid', 'publicJwk', 'actions']) || !text(value.issuer) || !text(value.kid) ||
      !Array.isArray(value.actions) || value.actions.length !== 2 || value.actions[0] !== 'recent' || value.actions[1] !== 'hold') return false
  const key = value.publicJwk
  if (!record(key) || !exact(key, ['kty', 'crv', 'x', 'y']) || key.kty !== 'EC' || key.crv !== 'P-256' || !coordinate(key.x) || !coordinate(key.y)) return false
  try {
    await crypto.subtle.importKey('jwk', key, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    return true
  } catch { return false }
}

/** An unknown version can renew ordinary policy without retaining opaque fields. */
export async function validatePreview(rt: Runtime, policy: Envelope): Promise<boolean> {
  const value = policy.preview_authority
  if (value === undefined) return true
  if (!record(value) || !positive(value.v)) return false
  if (value.v !== 1) {
    policy.preview_authority = { v: value.v, unsupported: await hash(value) }
    return true
  }
  return exact(value, ['v', 'generation', 'owner_id', 'binding']) && positive(value.generation) && text(value.owner_id) &&
    fresh(policy, rt.now()) && await validBinding(value.binding) && (value.binding === null || separateKey(rt, value.binding as PreviewBinding))
}

// Only a validated v1 claim can advance the installation's generation floor.
export function previewGeneration(policy: Envelope) {
  const claim = policy.preview_authority as Claim | undefined
  return claim?.v === 1 ? claim.generation : 0
}

type Answer = { adopted: { seq: unknown; revision: unknown }; door: unknown }

/** Prepare one compare-and-swap. Only release the signed response after its exact
 * envelope wins, including the generation floor across omissions and withdrawals. */
export async function preparePreview(rt: Runtime, policy: Envelope, token: string, previous: Envelope | null, answer: Answer, direct: boolean) {
  const prior = previous?._preview as Ledger | undefined
  const claim = policy.preview_authority as Claim | undefined
  if (claim?.v !== 1) return { ledger: prior && { generation: prior.generation, identity: prior.identity } }

  const { generation, owner_id, binding } = claim
  const identity = await identityOf(policy)
  if (prior && (generation < prior.generation || generation === prior.generation && identity !== prior.identity)) return error('policy_stale', 409)
  const ledger: Ledger = { generation, identity }
  if (!direct || !rt.options.preview || prior?.generation === generation && !prior.enrollment) return { ledger }
  try {
    const kids = signingKids(token, policy.revision_signature)
    const paired = await previewPairing(rt, policy, owner_id, binding, kids)
    if (!paired || prior?.generation === generation && paired.fingerprint !== prior.enrollment?.fingerprint) return { ledger }
    const body = JSON.stringify({ ...answer, adopted: { ...answer.adopted, preview_generation: generation } })
    const signature = await paired.sign(token, body)
    const response = new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'RER-Policy-Signature': signature } })
    ledger.enrollment = { fingerprint: paired.fingerprint, kids }
    return { ledger, response }
  } catch {
    // Missing verification, an unreadable stop/owner, or no signer must not
    // prevent application of a signed Pause, withdrawal or ordinary policy.
    return { ledger }
  }
}

async function current(rt: Runtime, expected?: string) {
  if (!rt.options.trust || !rt.options.preview) return null
  const { db } = rt.options
  const stored = expected ?? await db.prepare('SELECT envelope FROM agent_door_state WHERE id=1 AND local_paused=0').first<string>('envelope')
  if (!stored) return null
  const policy = JSON.parse(stored)
  const claim: Claim = policy.preview_authority
  const ledger: Ledger = policy._preview
  if (claim?.v !== 1 || !ledger?.enrollment || ledger.generation !== claim.generation || policy.paused !== false || !fresh(policy, rt.now())) return null
  if (ledger.identity !== await identityOf(policy)) return null
  const paired = await previewPairing(rt, policy, claim.owner_id, claim.binding, ledger.enrollment.kids, stored)
  if (!paired || paired.fingerprint !== ledger.enrollment.fingerprint || !fresh(policy, rt.now())) return null
  return { claim, nativeOwnerId: paired.nativeOwnerId, business: policy.business, installationId: policy.sub, exp: policy.exp }
}

export async function previewReceipt(rt: Runtime, stored: string, response?: Response) {
  if (!response) return null
  try { return await current(rt, stored) ? response : null } catch { return null }
}

export async function currentPreviewAuthority(rt: Runtime, action: PreviewAction): Promise<PreviewAuthority | null> {
  try {
    if (action !== 'recent' && action !== 'hold') return null
    const live = await current(rt)
    if (!live?.claim.binding?.actions.includes(action)) return null
    const { claim: { generation, owner_id, binding }, ...scope } = live
    return { ...scope, generation, owner_id, binding }
  } catch { return null }
}
