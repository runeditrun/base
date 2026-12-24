import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import { proveConditionalDiscovery } from './conditional-discovery.mjs'
import { proveJourneySponsors } from './journey-sponsors.mjs'
import { proveSurfaceDiscovery } from './surface-discovery.mjs'
import { runtime } from './runtime.mjs'

export async function proveGrantDiscovery(t) {
  await proveJourneySponsors(t)
  const r = await runtime({ toolNames: [
    { name: 'synthetic.catalogue.list', scope: 'catalogue:read' },
    { name: 'synthetic.sales.list', scope: 'sales:read' },
    { name: 'synthetic.catalogue.internal', scope: 'catalogue:read', exposure: 'invoke' },
    'synthetic.records.list',
  ] })
  t.after(() => r.close())
  assert.equal((await r.adopt()).status, 200)
  await proveConditionalDiscovery(r)
  const agent = (sub, scope) => r.token({ act: { sub, name: sub }, scope })
  const catalogue = await agent('catalogue', 'catalogue:read')
  const sales = await agent('sales', 'sales:read')
  const both = await agent('both', 'sales:read catalogue:read')
  const list = async token => {
    const { status, result } = await r.mcp('tools/list', {}, { token })
    assert.equal(status, 200)
    assert.equal(result.cacheScope, 'private')
    return result.tools.map(tool => tool.name)
  }
  const denied = async (token, domain) => {
    const reply = await r.tool(`${domain}.list`, {}, { token })
    assert.equal(reply.status, 403)
    assert.equal(reply.error.data.code, 'insufficient_scope')
    assert.equal(reply.error.data.scope, `${domain}:read`)
  }
  const grant = (id, scopes) => r.db.prepare('INSERT OR REPLACE INTO test_grants VALUES(?,?)').bind(id, JSON.stringify(scopes)).run()

  assert.deepEqual([await list(catalogue), await list(sales)], [['synthetic.catalogue.list'], ['synthetic.sales.list']])
  assert.equal((await r.tool('catalogue.list', {}, { token: catalogue })).result.isError, false)
  assert.equal((await r.tool('sales.list', {}, { token: sales })).result.isError, false)
  await denied(catalogue, 'sales')
  await denied(sales, 'catalogue')
  await proveSurfaceDiscovery(r, catalogue, sales, await agent('reviewer', 'sales:read'))

  assert.deepEqual(await list(both), ['synthetic.catalogue.list', 'synthetic.sales.list'])
  await grant('both', ['sales:read', 'records:read'])
  assert.deepEqual(await list(both), ['synthetic.sales.list'])
  await denied(both, 'catalogue')
  await grant('both', [])
  assert.deepEqual(await list(both), [])

  assert.deepEqual(await list(r.localToken), ['synthetic.events.list', 'synthetic.records.list'])
  await grant('synthetic-base-local', ['records:read', 'sales:read'])
  assert.deepEqual(await list(r.localToken), ['synthetic.records.list'])
  await denied(r.localToken, 'sales')
  await denied(r.localToken, 'events')
  assert.equal((await r.person('/agents/api/agents/synthetic-base-local/revoke', {})).status, 200)
  assert.equal((await r.mcp('tools/list', {}, { token: r.localToken })).status, 401)

  const revoked = { agents: ['sales'], consents: [] }
  const signed = await r.adopt(undefined, { revoked })
  assert.equal(signed.status, 200)
  const digest = createHash('sha256').update(signed.policy).digest('hex')
  assert.equal(signed.receipt, digest)
  const head = '/agents/api/policy/head'
  assert.equal((await r.person(head)).body.head.policy_sha256, digest)
  // The stored policy is the signed claims and nothing else, so an earlier door compares it unchanged. The receipt has
  // its own place, which no agent is shown, and one that an earlier door wrote into the policy goes with the next one.
  const claims = JSON.parse(Buffer.from(signed.policy.split('.')[1], 'base64url').toString())
  const saved = async () => JSON.parse(await r.db.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first('envelope'))
  assert.deepEqual(await saved(), claims)
  const feed = (await r.tool('events.list', {}, { token: await agent('feed', 'events:read') })).result.structuredContent.events
  assert.ok(feed.some(event => event.type === 'policy.adopted') && !/receipt/.test(JSON.stringify(feed)), JSON.stringify(feed))
  assert.ok(!JSON.stringify((await r.db.prepare('SELECT event FROM test_callbacks').all()).results).includes(digest))
  await r.db.prepare("UPDATE agent_door_state SET envelope=json_set(envelope,'$.receipt_sha256',?) WHERE id=1").bind('0'.repeat(64)).run()
  assert.equal((await r.person(head)).body.head.policy_sha256, '0'.repeat(64))
  await r.db.prepare("UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1").run()
  assert.equal((await r.person(head, undefined, { authorization: 'Bearer ' + both })).status, 403)
  assert.equal((await r.fetch(head)).status, 401)
  assert.equal((await r.mcp('tools/list', {}, { token: sales })).status, 401)
  assert.deepEqual(await list(catalogue), ['synthetic.catalogue.list'])

  const partial = { ...autonomousPolicy(), rules: [{ id: 'external', class: 'external', do: 'autonomous' }] }
  const conflict = await r.adopt(partial)
  assert.equal(conflict.status, 409)
  assert.equal(conflict.receipt, null)
  assert.equal((await r.person(head)).body.head.policy_sha256, digest)
  assert.equal((await r.adopt(partial, { revoked })).status, 200)
  assert.equal((await r.mcp('tools/list', {}, { token: sales })).status, 401)
  assert.deepEqual(await list(catalogue), [], 'the grant cannot supply a missing standard policy rule')
}
