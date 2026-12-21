import assert from 'node:assert/strict'
import { runAgentDoorConformance, validateAgentSurface } from '../conformance/index.mjs'
import { runtime } from './runtime.mjs'

export async function proveJourneySponsors(t) {
  const tools = ['catalogue', 'sales'].map(role => ({
    name: `synthetic.${role}.list`, scope: `${role}:read`, visibleTo: [role],
    readOnly: true, classes: ['standard'], clauses: ['BASE-AGENT-002'],
  }))
  const r = await runtime({ resourceScope: 'events:read', toolNames: tools.map(({ name, scope }) => ({ name, scope })) })
  t.after(() => r.close())
  const member = { id: crypto.randomUUID(), email: 'analyst@example.com', role: 'member', name: 'Analyst', invite: 1 }
  const roster = async () => assert.equal((await r.settings({ team: [member] })).status, 200)
  await roster()
  const cookie = await r.signIn(member.email)
  await roster()
  await r.setNow(null)
  const person = { ...r.c.person, label: 'owner' }
  const sponsors = [person, { label: 'analyst', sub: member.id, email: member.email, cookie }]
  tools.push({ name: 'synthetic.events.list', scope: 'events:read', visibleTo: ['catalogue', 'sales'],
    readOnly: true, classes: ['standard'], clauses: ['BASE-AGENT-010'] })
  const surface = {
    schema: 'rer-agent-surface/1', seed: 'synthetic', specialist: 'operations',
    discovery: { roles: { catalogue: 'Catalogue', sales: 'Sales' } }, tools,
    notTools: [], resources: ['synthetic://record/{id}'], witness: { tool: tools[0].name, args: {} },
    verification: { sponsors: sponsors.map(({ label, email }) => ({ label, email })),
      journeyRoles: { owner: ['catalogue'], analyst: ['sales'] } },
    journey: tools.map(({ name }, i) => ({ id: name, tool: name, sponsor: i === 1 ? 'analyst' : 'owner',
      args: {}, expect: [{ class: 'standard' }] })),
  }
  for (const mutate of [
    s => s.verification.sponsors.pop(),
    s => { s.journey[1].sponsor = 'owner' },
    s => { s.journey[0].args = { id: { $from: tools[1].name, pointer: '/id' } } },
  ]) {
    const invalid = structuredClone(surface)
    mutate(invalid)
    assert.equal(validateAgentSurface(invalid).ok, false)
  }
  const result = await runAgentDoorConformance({ fetch: r.fetch, origin: r.c.origin, signer: r.c.signer,
    business: r.c.business, surface, person, sponsors })
  assert.deepEqual(result.points.filter(point => !point.ok).map(point => point.id), [])
}
