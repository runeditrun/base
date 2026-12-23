import { z } from 'zod'
import { readImportDoorHistory, writeImportDoorSettings } from '../../../../../modules/import-kit/src/door/operator.ts'
import { schemaCurrent } from '../../../../../modules/import-kit/src/door/store.ts'
import { DoorError } from '../../../../../modules/import-kit/src/door/protocol.ts'
import type { D1Database as KitDatabase, D1Sql } from '../../../../../modules/import-kit/src/d1/index.ts'
import { importState } from '../../../../../modules/owner-claim/import-switch.mjs'
import type { Bindings } from '../../platform/bindings.server'
import { importOwnerPredicate, PEOPLE_DOOR_KEY } from './import-owner.server'

const settingsInput = z.object({ enabled: z.boolean(), revokedKids: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)).max(100).optional() }).strict()
const headers = { 'Cache-Control': 'no-store' }
const rows = (result: unknown) => (result as { results: Record<string, unknown>[] }).results
const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
const assertOwner = (db: KitDatabase, owner: D1Sql) => db.prepare(`SELECT CASE WHEN (${owner.sql}) THEN 1 ELSE json('IMPORT_DOOR_OWNER_REQUIRED') END`).bind(...owner.params ?? [])
export const businessImportAllowed = { sql: 'NOT EXISTS (SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1)' } satisfies D1Sql

/** Grant verification binds the request to this installation and mailbox.
 * Without a Business link the default opens only once the designated owner has completed setup. */
export function defaultImportPermission(env: Bindings): D1Sql {
  if (!env.RER_OWNER_CLAIM_PUBLIC_KEYS || !env.RER_OWNER_CLAIM_INSTALLATION_ID || !env.RER_OWNER_CLAIM_ISSUER) return { sql: '0' }
  return {
    sql: `EXISTS (SELECT 1 FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
      JOIN oa_first_run f ON f.singleton=b.singleton
      WHERE b.singleton=1 AND o.role='owner' AND o.status='active' AND o.email=? COLLATE NOCASE)`,
    params: [env.OWNER_EMAIL],
  }
}

export async function importOwnerResponse(request: Request, env: Bindings): Promise<Response | null> {
  const path = new URL(request.url).pathname
  if (!['/api/operator/import-settings', '/api/operator/import-history', '/api/operator/import-export'].includes(path)) return null
  if ((path === '/api/operator/import-settings' && !['GET', 'POST'].includes(request.method)) || (path !== '/api/operator/import-settings' && request.method !== 'GET')) return json({ error: 'method_not_allowed' }, 405)
  const owner = await importOwnerPredicate(request, env)
  if (!owner) return json({ error: 'owner_required' }, 401)
  const db = env.DB as unknown as KitDatabase
  try {
    await schemaCurrent(db)
    if (path === '/api/operator/import-settings') {
      if (request.method === 'POST') {
        const input = settingsInput.safeParse(await request.json().catch(() => null))
        if (!input.success) return json({ error: 'invalid_settings' }, 400)
        await writeImportDoorSettings(db, PEOPLE_DOOR_KEY, input.data, owner)
      }
      const initial = defaultImportPermission(env), linked = await importState(db, { key: PEOPLE_DOOR_KEY, setting: env.RER_IMPORT_DOOR })
      const result = await db.batch([assertOwner(db, owner),
        db.prepare(`SELECT CASE WHEN ${businessImportAllowed.sql} THEN
          COALESCE((SELECT enabled FROM ik_door_settings WHERE installation_id=?), (${initial.sql})) ELSE 0 END AS enabled`)
          .bind(PEOPLE_DOOR_KEY, ...initial.params ?? []),
        db.prepare('SELECT kid FROM ik_door_revoked_keys WHERE installation_id=? ORDER BY kid').bind(PEOPLE_DOOR_KEY), assertOwner(db, owner)])
      // With a Business link this is the owner's own choice: a pause closes imports and leaves the choice as it is.
      const enabled = linked ? ['open', 'paused'].includes(linked) : env.RER_IMPORT_DOOR !== 'off' && rows(result[1])[0].enabled === 1
      return json({ enabled, revokedKids: rows(result[2]).map(row => row.kid) })
    }
    if (path === '/api/operator/import-history') return json({ history: await readImportDoorHistory(db, PEOPLE_DOOR_KEY, owner) })
    // Native-created records belong in the same portable source format as imports.
    const result = await db.batch([assertOwner(db, owner), db.prepare('SELECT id AS ref,name,email,details FROM people ORDER BY id'), assertOwner(db, owner)])
    return json(rows(result[1]).map(row => ({ ...row, details: JSON.parse(String(row.details)) })))
  } catch (error) {
    return json({ error: error instanceof DoorError ? error.code : 'import_settings_conflict' }, error instanceof DoorError ? error.status : 409)
  }
}
