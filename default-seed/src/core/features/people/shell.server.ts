import type { Session } from '../../../../../modules/operator-auth/index.mjs'
import { escapeHtml } from '../../../../../modules/custom-fields/index.ts'
import { seeOther } from '../../../../../foundation/runtime/command-receipts'
import { themeFrame } from '../../../../../foundation/runtime/theme-frame'
import type { Bindings } from '../../platform/bindings.server'
import { sessionForRequest } from '../../platform/auth/session.server'
import { identity } from '../../app/identity'
import { theme } from '../../app/theme'

// The people pages' shared shell: one frame, one header set, one sign-in gate.
export const headers = { 'cache-control': 'no-store', 'referrer-policy': 'strict-origin', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' }

export async function htmlPage({ title, body, status = 200 }: { title: string; body: string; status?: number }) {
  const frame = await themeFrame(theme)
  const html = `<!doctype html><html lang="en"${frame.htmlClass}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · ${escapeHtml(identity.product)}</title>${frame.head}</head><body><main>${frame.brand}
${body}
<p><a href="/app">Back to the operator app</a></p></main></body></html>`
  return new Response(html, { status, headers: { ...headers, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': `default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; ${frame.policy}` } })
}

/** Signed-in owners and admins on this origin, or the response that turns anyone else away. */
export async function operatorGate(request: Request, bindings: Bindings, methods: string[]): Promise<{ session: Session } | { response: Response }> {
  const url = new URL(request.url)
  if (bindings.AUTH_ORIGIN && url.origin !== bindings.AUTH_ORIGIN) return { response: new Response('Not found', { status: 404, headers }) }
  if (!methods.includes(request.method)) return { response: new Response('Method not allowed', { status: 405, headers: { ...headers, allow: methods.join(', ') } }) }
  if (request.method === 'POST' && (request.headers.get('origin') !== url.origin || request.headers.get('sec-fetch-site') === 'cross-site')) return { response: new Response('Cross-site request refused', { status: 403, headers }) }
  const session = await sessionForRequest(bindings, request)
  if (!session) return { response: seeOther(`/signin?returnTo=${encodeURIComponent(url.pathname)}`, headers) }
  if (!['owner', 'admin'].includes(session.operator.role)) return { response: new Response('Operator role required', { status: 403, headers }) }
  return { session }
}
