import { OWNER_CLAIM_STATUS_PATH, ownerClaimStatusResponse } from '../../../foundation/runtime/owner-claim-status.ts'
import { verifyRerGrant } from '../../import-kit/src/door/grants.ts'
import { createOwnerClaimHandler } from '../../owner-claim/index.mjs'
import { isActiveOperator, type AuthConfig, type Operator } from '../../operator-auth/index.mjs'
import type { OwnerSponsorOptions } from '../owner-sponsor.ts'
import type { Trust } from '../types.ts'

export function ownerSponsorSeed(db: D1Database, config: AuthConfig, trust: Trust, clock: () => number) {
  const claimTrust = { ...trust, expectedEmail: config.OWNER_EMAIL }
  const doorKey = trust.installationId
  const claim = createOwnerClaimHandler({ ...claimTrust, db, authConfig: config, clock, clientIp: request => request.headers.get('CF-Connecting-IP') ?? '' })
  const nativeOwner = {
    sql: `SELECT o.id,o.email FROM oa_operators o JOIN oa_bootstrap b ON b.claim_id=o.id
      JOIN oc_owner_claims c ON c.operator_id=o.id WHERE o.role='owner' AND o.status='active'
      AND c.completed=1 AND c.installation_id=?`,
    params: [doorKey],
  }
  const options: OwnerSponsorOptions = {
    doorKey, nativeOwner, scopes: ['records:read', 'records:write'],
    status: request => ownerClaimStatusResponse(request, { db, doorKey, trust: () => claimTrust, verify: verifyRerGrant, deployment: {} }),
    async person(id, guard) {
      const operator = await db.prepare(`SELECT id,email,display_name AS displayName,role,status,version,created_at AS createdAt
        FROM oa_operators WHERE id=? AND EXISTS(${guard.sql})`).bind(id, ...guard.params).first<Operator>()
      return operator && { id, email: operator.email, name: operator.displayName, role: operator.role, active: isActiveOperator(operator, config.allowList) }
    },
  }
  return { options, handle: (request: Request) => new URL(request.url).pathname === OWNER_CLAIM_STATUS_PATH ? options.status(request) : claim(request) }
}
