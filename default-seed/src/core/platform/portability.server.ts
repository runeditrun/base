import evidence from 'virtual:rer-legacy-migration-evidence'
import { createPortabilityHandler } from '../../../../modules/portability/index.mjs'
import { workerMigrations } from '../../../../modules/portability/worker-history.mjs'
import { portabilityPolicy } from './portability-policy.mjs'
import { sessionForRequest } from './auth/session.server'
import type { Bindings } from './bindings.server'

/** `rer export --target remote` and `rer import --target remote`: the owner's whole
 * backup out of this installation, or into it while it is still empty. */
export async function portabilityResponse(request: Request, env: Bindings): Promise<Response | null> {
  if (!env.FILES) return Response.json({ error: 'missing_bucket' }, { status: 503, headers: { 'cache-control': 'no-store' } })
  const handle = await createPortabilityHandler({
    db: env.DB, buckets: { FILES: env.FILES }, policy: portabilityPolicy, appOrigin: env.AUTH_ORIGIN,
    migrations: () => workerMigrations(env.DB, portabilityPolicy, evidence),
    async authorize(request) {
      const session = await sessionForRequest(env, request)
      return session?.operator.role === 'owner' ? session.operator.id : null
    },
  })
  return handle(request)
}
