import type { OwnerClaimImportDoor } from '../../../../modules/demo/owner-claim-status.mjs'
import type { Bindings } from '../platform/bindings.server'
import { businessImportAllowed, defaultImportPermission } from './people/import-settings.server'
import { PEOPLE_DOOR_KEY } from './people/import-owner.server'

/** The people door, as Base's owner-claim-status door (modules/demo/owner-claim-status.mjs, mounted by withDemo)
 * reports it: its revoked keys and, while no Business link is in place, its switch with the owner-ready default. */
export function ownerClaimImportDoor(env: Bindings): OwnerClaimImportDoor {
  const initial = defaultImportPermission(env)
  return {
    key: PEOPLE_DOOR_KEY,
    enabled: env.RER_IMPORT_DOOR === 'off' ? { sql: '0' } : { sql: `CASE WHEN ${businessImportAllowed.sql}
      THEN COALESCE((SELECT enabled FROM ik_door_settings WHERE installation_id=?), (${initial.sql})) ELSE 0 END`,
      params: [PEOPLE_DOOR_KEY, ...initial.params ?? []] },
  }
}
