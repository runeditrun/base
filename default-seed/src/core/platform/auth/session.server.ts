import { policyDefinitions } from '../../features/policies/definitions.server'
import { createOperatorAuth } from '../../../../../modules/operator-auth/index.mjs'
import { businessOpenProof } from '../../../../../modules/owner-claim/business-open.mjs'
import { PEOPLE_DOOR_KEY } from '../../features/people/door-key'
import type { Bindings } from '../bindings.server'
import { businessTrust } from '../business-trust.server'
import { authConfig } from './config.server'
import { operatorMail, operatorMailHooks } from './mail.server.mjs'
import { businessSettings } from '../business.server'

export function operatorAuth(bindings: Bindings, waitUntil?: (promise: Promise<unknown>) => void) {
  const trust = businessTrust(bindings)
  return createOperatorAuth({
    db: bindings.DB,
    scheduledPolicies: policyDefinitions,
    config: authConfig(bindings),
    mailSender: operatorMail(bindings),
    mailProofDeployment: bindings,
    hooks: operatorMailHooks(bindings),
    businessSettings: businessSettings(bindings),
    ...(trust ? { businessOpenProof: businessOpenProof({ db: bindings.DB, trust, doorKey: PEOPLE_DOOR_KEY,
      // The door imports this module, so it is loaded only when an Open names a request.
      approvalWaits: async ask => (await import('../../../agent-door/index.server')).baseAgentDoor(bindings).approvalWaits(ask) }) } : {}),
    // Cloudflare overwrites this at the public Worker boundary. Local review
    // listeners must bind loopback; forwarded headers are never trusted.
    clientIp: (request) => request.headers.get('CF-Connecting-IP') ?? '',
    waitUntil,
  })
}

export async function sessionForRequest(bindings: Bindings, request: Request) {
  return operatorAuth(bindings).getSession(request)
}
