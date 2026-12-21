import assert from 'node:assert/strict'
import { CORE_CAPABILITIES } from '../capabilities.mjs'
import { checkToolDiscovery, validateAgentSurface } from '../conformance/index.mjs'
import { validToolName } from '../conformance/tool-name.mjs'

function declaration(first = 'synthetic.catalogue.list') {
  const tools = [
    { name: first, scope: 'catalogue:read', visibleTo: ['catalogue'] },
    { name: 'synthetic.sales.list', scope: 'sales:read', visibleTo: ['sales', 'reviewer'] },
  ].map(tool => ({ ...tool, description: 'Read native records.', readOnly: true, classes: ['standard'], clauses: ['BASE-AGENT-002'] }))
  return {
    schema: 'rer-agent-surface/1', seed: 'synthetic', specialist: 'operations', capabilities: CORE_CAPABILITIES,
    discovery: { roles: { catalogue: 'Catalogue', sales: 'Sales', reviewer: 'Review' } },
    tools, notTools: [], resources: [], witness: { tool: first, args: {} },
    journey: tools.map(({ name }) => ({ id: name, tool: name, args: {}, expect: [{ class: 'standard' }] })),
  }
}

function checkLegacyNames() {
  const name = 'read_catalogue'
  const legacy = { ...declaration(name), legacyToolNames: [name] }
  assert.equal(validateAgentSurface(legacy).ok, true)
  assert.equal(validToolName(name, legacy.seed), false)
  assert.equal(validateAgentSurface(declaration(name)).ok, false)
  for (const value of [true, name, [], [name, name], [name, 'unused'], ['read_other']])
    assert.equal(validateAgentSurface({ ...legacy, legacyToolNames: value }).ok, false)
  for (const invalid of ['*', 'read_*', 'Read', 'read catalogue', 'foreign.read', 'synthetic..read', 'a'.repeat(129)])
    assert.equal(validateAgentSurface({ ...declaration(invalid), legacyToolNames: [invalid] }).ok, false)
  assert.equal(validateAgentSurface({ ...legacy, tools: [...legacy.tools, legacy.tools[0]] }).ok, false)
  assert.equal(validateAgentSurface({ ...legacy, witness: { tool: 'synthetic.read_catalogue', args: {} } }).ok, false)
}

function checkPolicyMeasures() {
  for (const cls of ['money', 'commitment']) {
    const surface = declaration()
    surface.tools[0].classes.push(cls)
    const facts = { measure: 0.005, currency: 'usd' }
    surface.journey[0].expect.push({ class: cls, facts })
    const accepts = policyMeasures => validateAgentSurface({ ...surface, policyMeasures }).ok
    const units = { [cls]: 'major-millionths' }
    assert.equal(accepts(), false)
    assert.equal(accepts({ [cls]: 'minor' }), false)
    assert.equal(accepts({ ...units, standard: 'major-millionths' }), false)
    assert.equal(accepts({ money: 'major-millionths', commitment: 'major-millionths' }), false)
    for (const value of [0.005, 0.000001, 1.000001, 0, 1]) {
      facts.measure = value
      assert.equal(accepts(units), true)
    }
    for (const value of [0.0000001, 0.0050001, 0.1 + 0.2, -1, Number.MAX_SAFE_INTEGER, Infinity, NaN, '0.005']) {
      facts.measure = value
      assert.equal(accepts(units), false)
    }
    facts.measure = 0.005
    delete facts.currency
    assert.equal(accepts(units), false)
  }
}

export async function proveSurfaceDiscovery(r, catalogue, sales, reviewer) {
  checkLegacyNames()
  checkPolicyMeasures()
  const surface = declaration()
  const session = (label, token) => ({ label, roles: [label], async rpc(method, params) {
    assert.equal(method, 'tools/list')
    assert.deepEqual(params, {})
    const reply = await r.mcp(method, params, { token })
    assert.equal(reply.status, 200)
    return reply.result
  } })
  const a = session('catalogue', catalogue), b = session('sales', sales), c = session('reviewer', reviewer)
  const report = await checkToolDiscovery(surface, [a, b, c])
  assert.deepEqual(report.points.filter(point => !point.ok), [])
  assert.equal(report.ok, true)

  const failures = async sessions => {
    const result = await checkToolDiscovery(surface, sessions)
    assert.equal(result.ok, false)
    return result.points.filter(point => !point.ok)
  }
  for (const visibleTo of [[], ['sales', 'sales'], ['unknown'], undefined]) {
    const invalid = declaration()
    invalid.tools[1].visibleTo = visibleTo
    assert.ok(validateAgentSurface(invalid).points.some(p => p.id.endsWith('.visibleTo') && !p.ok))
  }
  assert.ok((await failures([a])).some(p => p.id.endsWith('.sessions')))
  const refused = await failures([a, b, { ...c, rpc() { throw Error('private fixture value') } }])
  assert.ok(refused.some(p => p.id.endsWith('registry.session.reviewer')))
  assert.doesNotMatch(JSON.stringify(refused), /private fixture value/)
  let calls = 0
  const unstable = await failures([a, b, { ...c, async rpc(...args) {
    const result = await c.rpc(...args)
    if (++calls === 2) result.tools = []
    return result
  } }])
  assert.ok(unstable.some(p => p.id.endsWith('001.4.session.reviewer')))
  const swapped = await failures([{ ...a, rpc: b.rpc }, { ...b, rpc: a.rpc }])
  assert.ok(swapped.some(p => p.id.endsWith('registry.session.catalogue') && p.detail.includes('synthetic.sales.list')))
  assert.ok(!swapped.some(p => p.id.endsWith('.union')), 'same union, wrong sessions')
  assert.ok((await failures([b, c])).some(p => p.id.endsWith('.union') && p.detail.includes('synthetic.catalogue.list')))
  for (const bad of [{ ...b, rpc: a.rpc }, { ...b, label: a.label }, { ...b, roles: ['unknown'] }, { ...b, roles: [] }])
    assert.ok((await failures([a, bad])).some(p => p.id.includes('.sessions.')))

  // Corrupt evidence from one real response at a time. A good copy from a
  // different session cannot mask the damaged one.
  const corrupt = edit => failures([a, b, { ...c, async rpc(...args) {
    const result = await c.rpc(...args)
    edit(result.tools)
    return result
  } }])
  for (const [edit, marker] of [
    [tools => tools.pop(), 'Missing ["synthetic.sales.list"]'],
    [tools => tools.push(tools[0]), 'duplicate ["synthetic.sales.list"]'],
    [tools => tools.push({ ...tools[0], name: 'synthetic.extra' }), 'unexpected ["synthetic.extra"]'],
  ]) assert.ok((await corrupt(edit)).some(p => p.id.endsWith('registry.session.reviewer') && p.detail.includes(marker)))
  for (const [edit, point] of [
    [tool => { tool.annotations.readOnlyHint = false }, '002.3'],
    [tool => { tool._meta['com.runeditrun/scope'] = 'catalogue:read' }, '006.1'],
    [tool => { tool._meta['com.runeditrun/classes'] = {} }, '006.1'],
    [tool => { tool._meta['com.runeditrun/clauses'] = [] }, '006.1'],
    [tool => { tool.description = 'Different' }, '002.1.description'],
    [tool => { delete tool.outputSchema }, '002.2.schema'],
    [tool => { tool.inputSchema.properties.extra = { type: 'string' } }, '002.1.shared'],
  ]) assert.ok((await corrupt(tools => edit(tools[0]))).some(p => p.id.endsWith(point + '.synthetic.sales.list.session.reviewer')))
}
