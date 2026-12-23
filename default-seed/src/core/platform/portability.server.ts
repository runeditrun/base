import evidence from 'virtual:rer-legacy-migration-evidence'
import { createPortabilityHandler, PortabilityError } from '../../../../modules/portability/index.mjs'
import { workerMigrations } from '../../../../modules/portability/worker-history.mjs'
import { portabilityPolicy } from './portability-policy.mjs'
import { operatorAuth } from './auth/session.server'
import type { Bindings } from './bindings.server'

/** `rer export --target remote` and `rer import --target remote`: the owner's whole
 * backup out of this installation, or into it while it is still empty. */
export async function portabilityResponse(request: Request, env: Bindings): Promise<Response | null> {
  if (!env.FILES) return Response.json({ error: 'missing_bucket' }, { status: 503, headers: { 'cache-control': 'no-store' } })
  const handle = await createPortabilityHandler({
    db: env.DB, buckets: { FILES: env.FILES }, policy: portabilityPolicy, appOrigin: env.AUTH_ORIGIN,
    migrations: () => workerMigrations(env.DB, portabilityPolicy, evidence),
    async authorize(request, { operation, jobId }) {
      const auth = operatorAuth(env), session = await auth.getSession(request)
      if (session?.operator.role !== 'owner') return null
      // A backup is everything at once, so the owner confirms when one starts. Its parts then come to the session that
      // started it, however long that takes. A restore only fills an empty installation.
      if (operation === 'export' && jobId === null && !await auth.provenWhereMailReaches!(request)) throw new PortabilityError('step_up_required', 403)
      return session.operator.id
    },
  })
  return handle(request)
}
