import { createAgentDoor, operatorAuthPeople, type AgentDoor, type Trust } from '../../../modules/agent-door/index.ts'
import type { Bindings } from '../core/platform/bindings.server'
import { authConfig } from '../core/platform/auth/config.server'
import { operatorAuth } from '../core/platform/auth/session.server'
import { accessTools, operatorResource } from './access-tools'
import { peopleTools, personResource } from './people-tools'
import { baseAnswers } from './answers'
import { archiveCheckpoint } from './erasure'
import { requirePeopleAccess } from './repository.server'
import { companyStops } from '../core/features/people/stops.server'

function trust(bindings: Bindings): Trust | null {
  const issuer = bindings.RER_OWNER_CLAIM_ISSUER, installationId = bindings.RER_OWNER_CLAIM_INSTALLATION_ID
  const appOrigin = bindings.RER_OWNER_CLAIM_APP_ORIGIN ?? bindings.AUTH_ORIGIN, publicKeys = bindings.RER_OWNER_CLAIM_PUBLIC_KEYS
  if (![issuer, installationId, bindings.RER_OWNER_CLAIM_APP_ORIGIN, publicKeys].some(Boolean)) return null
  if (!issuer || !installationId || !appOrigin || !publicKeys) throw new Error('Incomplete agent door trust configuration')
  return { issuer, installationId, appOrigin, publicKeys: JSON.parse(publicKeys) as Trust['publicKeys'] }
}

async function installationOwner(bindings: Bindings) {
  const owner = await bindings.DB.prepare("SELECT id FROM oa_operators WHERE role='owner' AND status='active' ORDER BY created_at,id LIMIT 1").first<{ id: string }>()
  return owner ? people(bindings).person(owner.id) : null
}
const people = (bindings: Bindings) => operatorAuthPeople({ db: bindings.DB, allowList: authConfig(bindings).allowList, session: request => operatorAuth(bindings).getSession(request),
  // A paired owner always has a way to show who they are: Open in the Business. An unpaired tool without mail has none.
  provenNow: request => operatorAuth(bindings).provenWhereMailReaches!(request),
  // In a paired tool an owner key does not show the person, so there it is no way to this proof.
  ...(trust(bindings) ? { provesPerson: (request: Request) => operatorAuth(bindings).provesPerson!(request) }
    : { provenWithoutMail: (request: Request, returnTo: string) => operatorAuth(bindings).provenWithoutMail!(request, returnTo) }) })

export function baseAgentDoor(bindings: Bindings): AgentDoor {
  const stops = companyStops(bindings)
  return createAgentDoor({
    seed: 'base', name: 'Base', specialist: 'operations', db: bindings.DB, origin: bindings.AUTH_ORIGIN, trust: trust(bindings),
    erasure: { secret: bindings.SESSION_SECRET, async fenced(name, args) {
      if (name === 'base.people.erase') return false
      if (typeof args.id === 'string' && name.startsWith('base.people.')) {
        return !!await bindings.DB.prepare("SELECT 1 FROM person_erasure_redactions WHERE person_id=? UNION ALL SELECT 1 FROM rer_erasure_operations WHERE entity='person' AND phase='deleting' AND json_extract(subject,'$.id')=?").bind(args.id, args.id).first()
      }
      return false
    } },
    checkpoint: () => archiveCheckpoint(bindings.DB),
    // The shared adapter proves relay availability from durable bs_settings.stopped.
    people: people(bindings),
    tools: [...peopleTools(bindings), ...accessTools(bindings), ...stops.tools({ clauses: ['BASE-AGENT-002', 'BASE-AGENT-006'], allow: ctx => requirePeopleAccess(ctx.person) })],
    instructions: stops.round, resources: [personResource, operatorResource(bindings)], answers: baseAnswers,
    // The installing agent grants itself people reads under install authority, never through a person's click.
    installer: {
      keys: bindings.RER_AGENT_INSTALLER_KEYS ? JSON.parse(bindings.RER_AGENT_INSTALLER_KEYS) as Record<string, JsonWebKey> : null,
      sponsor: () => installationOwner(bindings),
      jobs: [{ id: 'people-read', title: 'Read people', scopes: ['people:read'] }],
    },
    // The owner's own agent. Access changes and erasure are left out: without a company policy, nothing would hold them for a yes.
    ownKeys: { look: ['people:read', 'events:read', 'stops:read'], work: ['people:write', 'stops:write'],
      words: { work: 'It can add people and notes, and record who does not want to be written to. It cannot erase anybody or change who has access.' } },
    imports: { setting: bindings.RER_IMPORT_DOOR },
    notTools: [
      { clauses: ['BASE-AGENT-003'], reason: 'import-door' },
      { clauses: ['BASE-AGENT-003'], reason: 'installation' },
    ],
  })
}
