import assert from 'node:assert/strict'
import { createAgentDoor, operatorAuthPeople, ToolRefusal } from '../index.ts'

// Two operations share a primary. The seed alone knows who can delegate each.
export async function proveConditionalDiscovery(r) {
  const { c, db } = r
  const member = { id: crypto.randomUUID(), name: 'Analyst', email: 'analyst@example.com', invite: 1 }
  const roster = async role => assert.equal((await r.settings({ team: [{ ...member, role }] })).status, 200)
  await roster('member')
  await r.signIn(member.email)
  await roster('member')

  const primary = 'reports:read', read = 'synthetic.reports.read', exportTool = 'synthetic.reports.export'
  const extras = new Map([[read, 'delegated:read'], [exportTool, 'delegated:export']])
  const reserved = 'synthetic.reports.private', internal = 'synthetic.reports.internal'
  function refusal(name, { person, scopes, consent }) {
    if (person.role === 'owner') return
    if (person.role !== 'admin' || !consent || !extras.has(name)) return 'unavailable'
    if (!scopes.includes(extras.get(name))) return 'extra_required'
  }
  const schema = { type: 'object', properties: {}, additionalProperties: false }
  const tools = [read, exportTool, reserved, internal].map(name => ({
    name, scope: primary, title: name, description: name, readOnly: true,
    exposure: name === internal ? 'invoke' : undefined,
    inputSchema: schema, outputSchema: schema, classes: ['standard'], clauses: ['BASE-AGENT-002'],
    classify(_args, ctx) {
      const code = refusal(name, ctx)
      if (code) throw new ToolRefusal(code, 'Native report access refused.')
      return [{ class: 'standard', facts: { measure: 1 } }]
    },
    async run() { return { result: {} } },
  }))
  let grant = [primary, ...extras.values()]
  const { issuer, installationId, kid } = c.signer
  const publicKeys = { [kid]: await crypto.subtle.exportKey('jwk', c.ring.publicKey) }
  const reports = filterTools => createAgentDoor({
    seed: 'synthetic', name: 'Reports', specialist: 'operations', origin: c.origin, db, tools, now: () => c.now,
    people: operatorAuthPeople({ db, session: async () => null }),
    trust: { issuer, installationId, appOrigin: c.origin, publicKeys },
    currentScopes: async () => grant, filterTools,
  })
  const door = reports(async (principal, names) => {
    const visible = names.filter(name => !refusal(name, principal))
    // Even an overbroad answer cannot add or reorder tools.
    return [...visible, ...visible, internal, 'synthetic.events.list'].reverse()
  })
  const token = (...scopes) => r.token({ sub: member.id, email: member.email, act: { sub: 'reports', name: 'Reports' }, scope: scopes.join(' ') })
  const owner = await r.token({ scope: primary })
  const pair = await token(primary, extras.get(read))
  async function rpc(bearer, name, app = door) {
    const method = name ? 'tools/call' : 'tools/list'
    const response = await app.handle(new Request(c.origin + '/mcp', {
      method: 'POST', headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: name ? { name, arguments: {} } : {} }),
    }))
    return response.json()
  }
  const list = async bearer => (await rpc(bearer)).result.tools.map(tool => {
    assert.equal(tool._meta['com.runeditrun/scope'], primary)
    return tool.name
  })
  const denied = async (bearer, name) => (await rpc(bearer, name)).result._meta['com.runeditrun/error'].code

  assert.deepEqual(await list(owner), [exportTool, reserved, read])
  assert.equal((await rpc(owner, reserved)).result.isError, false)
  assert.deepEqual(await list(pair), [])
  assert.equal(await denied(pair, read), 'unavailable')
  await roster('admin')
  assert.deepEqual(await list(await token(primary)), [])
  assert.deepEqual(await list(await token(extras.get(read))), [])
  assert.deepEqual(await list(await token(primary, extras.get(exportTool))), [exportTool])
  assert.deepEqual(await list(pair), [read])
  assert.equal((await rpc(pair, read)).result.isError, false)
  assert.equal(await denied(pair, exportTool), 'extra_required')
  assert.equal(await denied(pair, reserved), 'unavailable')
  const hidden = reports(() => [])
  assert.deepEqual((await rpc(pair, undefined, hidden)).result.tools, [])
  assert.equal((await rpc(pair, read, hidden)).result.isError, false)
  // The same grant outlives the policy copy and its same-revision refresh.
  // D1 checks wall time at commit even when the Worker clock is frozen.
  await r.setNow(Date.now())
  const exp = Math.floor(c.now / 1000) + 5
  assert.equal((await r.adopt(undefined, { exp })).status, 200)
  await r.setNow(exp * 1000)
  const lapse = await rpc(pair)
  assert.equal(lapse.error?.data.code, 'policy_unavailable')
  assert.equal(lapse.result, undefined)
  assert.deepEqual(Object.keys(lapse.error.data).sort(), ['code', 'message', 'next'])
  assert.doesNotMatch(JSON.stringify(lapse.error), /synthetic|reports:read|delegated:read/)
  assert.deepEqual((await rpc(pair, undefined, hidden)).result.tools, [])
  assert.deepEqual(await list(await token(primary)), [])
  assert.equal(await denied(pair, read), 'policy_unavailable')
  assert.equal((await r.adopt(undefined, { seq: c.seq, revision: c.revision })).status, 200)
  assert.deepEqual(await list(pair), [read])
  assert.equal((await rpc(pair, read)).result.isError, false)

  for (const filter of [() => true, async () => { throw new Error('private diagnostic') }]) {
    const failed = await rpc(pair, undefined, reports(filter))
    assert.equal(failed.error.data.code, 'tool_discovery_unavailable')
    assert.equal(failed.result, undefined)
    assert.doesNotMatch(JSON.stringify(failed), /private diagnostic/)
  }
  grant = [primary, extras.get(exportTool)]
  assert.deepEqual(await list(pair), [])
  assert.equal(await denied(pair, read), 'extra_required')
  grant = [primary, ...extras.values()]
  assert.deepEqual(await list(pair), [read])
  await roster('member')
  assert.deepEqual(await list(pair), [])
  assert.equal(await denied(pair, read), 'unavailable')
  assert.deepEqual(await list(owner), [exportTool, reserved, read])
}
