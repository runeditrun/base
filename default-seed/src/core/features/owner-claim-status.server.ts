import { verifyRerGrant } from '../../../../modules/import-kit/src/door/index.ts'
import { ownerClaimStatusResponse } from '../../../../foundation/runtime/owner-claim-status'
import type { Bindings } from '../platform/bindings.server'
import { businessTrust } from '../platform/business-trust.server'
import { businessImportAllowed, defaultImportPermission } from './people/import-settings.server'
import { PEOPLE_DOOR_KEY } from './people/import-owner.server'

/** Run Edit Run's app.verify_owner read (foundation/runtime/owner-claim-status.ts), with the people door's switch. */
export function ownerClaimStatus(request: Request, env: Bindings) {
  const initial = defaultImportPermission(env)
  return ownerClaimStatusResponse(request, {
    trust: () => businessTrust(env),
    verify: verifyRerGrant, db: env.DB, doorKey: PEOPLE_DOOR_KEY, deployment: env,
    importDoor: env.RER_IMPORT_DOOR === 'off' ? { sql: '0' } : { sql: `CASE WHEN ${businessImportAllowed.sql}
      THEN COALESCE((SELECT enabled FROM ik_door_settings WHERE installation_id=?), (${initial.sql})) ELSE 0 END`,
      params: [PEOPLE_DOOR_KEY, ...initial.params ?? []] },
  })
}
