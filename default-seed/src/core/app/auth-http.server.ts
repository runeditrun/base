import { AuthError, createAuthHandler, createSignInHandler, securityHeaders } from '../../../../modules/operator-auth/index.mjs'
import type { Bindings } from '../platform/bindings.server'
import { operatorAuth } from '../platform/auth/session.server'
import { localDevelopmentEnabled } from '../platform/auth/local.server.mjs'
import { ownerOnlyMail, relayOwnerEmail } from '../platform/auth/mail.server.mjs'
import { signinPresentation } from '../platform/auth/signin-options.server.mjs'
import { fontDocumentResponse } from '../../../../foundation/runtime/font-response'

export async function authResponse(request: Request, bindings: Bindings, waitUntil?: (promise: Promise<unknown>) => void): Promise<Response> {
  try {
    const auth = operatorAuth(bindings, waitUntil)
    await refuseTeammateMail(request, bindings, auth)
    return await fontDocumentResponse(await createAuthHandler(auth)(request)) ?? new Response('Not found', { status: 404 })
  } catch (error) {
    const known = error instanceof AuthError
    // A page's own form gets a page back, with the reason on it.
    if (known && error.code === 'teammate_mail_off' && new URL(request.url).pathname === '/auth/step-up' && request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
      return new Response(null, { status: 303, headers: { ...securityHeaders(), location: '/signin?notice=teammate_mail_off' } })
    return Response.json({ error: known ? error.code : 'auth_unavailable' }, {
      status: known ? error.status : 503, headers: securityHeaders(),
    })
  }
}

// On the Business relay only the owner receives mail: an admin's invitation, or a step-up link for a teammate, would
// be rejected at the relay and answer 503 mail_unavailable. Refuse them here with a code that says why. An owner's
// invitation goes through: the relay refuses the mail, and the owner is handed the one-time link to pass on.
async function refuseTeammateMail(request: Request, bindings: Bindings, auth: ReturnType<typeof operatorAuth>) {
  if (request.method !== 'POST' || !ownerOnlyMail(bindings)) return
  const path = new URL(request.url).pathname
  if (path === '/auth/invite') {
    const session = await auth.getSession(request)
    if (session && session.operator.role !== 'owner') throw new AuthError('teammate_mail_off', 403)
  }
  if (path === '/auth/step-up') {
    const session = await auth.getSession(request)
    if (session && session.operator.email.toLowerCase() !== relayOwnerEmail(bindings)) throw new AuthError('teammate_mail_off', 403)
  }
}

// The shared server-rendered sign-in page: it works before any script loads.
export async function signInResponse(request: Request, bindings: Bindings, waitUntil?: (promise: Promise<unknown>) => void): Promise<Response | null> {
  const presentation = signinPresentation(bindings)
  return fontDocumentResponse(await createSignInHandler(operatorAuth(bindings, waitUntil), {
    defaultReturnTo: '/setup',
    ...(ownerOnlyMail(bindings) ? { note: 'Email sign-in links on this tool reach only the Business owner. Teammates cannot receive them yet.' } : {}),
    ...(localDevelopmentEnabled(bindings) ? { noEmail: 'This local copy sends no email, so no sign-in link will arrive. Open it with the link printed in the terminal where it runs.' } : {}),
    async setup() {
      if (!bindings.SETUP_TOKEN || await bindings.DB.prepare('SELECT singleton FROM oa_bootstrap LIMIT 1').first()) return null
      return { instructions: presentation.setupInstructions }
    },
  })(request))
}
