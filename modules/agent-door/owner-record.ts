import { auditInsert, newAudit, type AuditRow, type SqlGuard } from './audit.ts'
import { isOwnKeyAgent, KEY_STOPPED } from './own-keys.ts'
import type { Agent, Person, Runtime } from './types.ts'

/** The history row of something an owner did themselves. `guard` keeps a press that changes nothing out of the history, so it
 * belongs in the batch of the change, before it. */
async function ownerRow(rt: Runtime, person: Person, tool: string, agent: Agent, change: Partial<Pick<AuditRow, 'resource' | 'classes'>>, guard: SqlGuard) {
  const row = newAudit(rt, { person, agent, source: 'local', scopes: [] }, tool, 'mcp', null)
  return auditInsert(rt, { ...row, ...change, decision: 'owner', outcome: 'done' }, undefined, guard)
}

export const pauseRecord = (rt: Runtime, person: Person, paused: boolean) =>
  ownerRow(rt, person, paused ? 'agent-door.agents.paused' : 'agent-door.agents.resumed', { id: '', name: '' }, {},
    { sql: 'coalesce((SELECT local_paused FROM agent_door_state WHERE id=1),0)<>?', bindings: [paused ? 1 : 0] })

export const ownAiRecord = (rt: Runtime, person: Person, guard: SqlGuard) =>
  ownerRow(rt, person, 'agent-door.own-ai.resumed', { id: '', name: '' }, {}, guard)

/** `granted`: this app has the table that holds agents which may never have called. */
export async function stopRecord(rt: Runtime, person: Person, id: string, granted: boolean) {
  const known = `SELECT name FROM agent_door_agents WHERE id=?1${granted ? ' UNION ALL SELECT agent_name FROM agent_door_installer_grants WHERE agent=?1' : ''}`
  const name = await rt.options.db.prepare(`${known} LIMIT 1`).bind(id).first<string>('name') ?? ''
  const own = isOwnKeyAgent(id)
  return ownerRow(rt, person, own ? KEY_STOPPED : 'agent-door.agent.stopped', { id, name },
    { resource: own ? { kind: 'agent-key', id: id.slice(4) } : { kind: 'agent', id }, classes: [{ class: 'access', facts: { measure: 1, direction: 'narrows' } }] },
    { sql: `NOT EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND revoked=1) AND (EXISTS(SELECT 1 FROM agent_door_agents WHERE id=?)${granted ? ' OR EXISTS(SELECT 1 FROM agent_door_installer_grants WHERE agent=?)' : ''})`,
      bindings: granted ? [id, id, id] : [id, id] })
}
