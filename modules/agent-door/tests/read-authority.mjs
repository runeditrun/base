import assert from 'node:assert/strict'
import { heldPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

// Change authority on the network edge of a native read, after it has
// selected a record. No second native read may substitute for that result.
export async function proveReadAuthority() {
  let during, reads = 0
  const r = await runtime({ readEdge: true, async outboundService(request) {
    assert.equal(request.url, 'https://records.invalid/status')
    reads++
    const change = during
    during = undefined
    await change?.()
    return new Response(null)
  } })
  try {
    const { c, db } = r
    const iat = Math.floor(c.now / 1000), exp = iat + 240
    const read = async (jti, requestState, name = 'synthetic.records.list') => r.mcp('tools/call',
      { name, arguments: {}, requestState }, { token: await r.token({ jti, exp }) })
    const retire = async token_id => {
      const revocation = await r.sign('rer-agent-access-revocation+jwt', {
        iss: c.signer.issuer, aud: c.origin, installation_id: c.signer.installationId,
        business: c.business, token_id, token_exp: exp, iat, exp,
      })
      const response = await r.post('/api/rer/agent-access/revoke', { revocation })
      assert.equal(response.status, 200)
      await response.body.cancel()
    }
    const withheld = async (change, call, expected) => {
      const before = reads
      during = change
      const answer = await call()
      assert.equal(reads, before + 1)
      assert.ok(answer.result?.isError || answer.status === 401)
      assert.equal(answer.result?._meta?.['com.runeditrun/error']?.code ?? answer.error?.data.code, expected)
      assert.equal(answer.result?.structuredContent, undefined)
      assert.equal(answer.result?._meta?.['com.runeditrun/receipt'], undefined)
      assert.ok(!JSON.stringify(answer).includes('private-record'))
    }
    assert.equal((await r.adopt()).status, 200)
    const written = await r.tool('records.write', { id: 'one', value: 'private-record', idempotency_key: 'one' })
    assert.equal(written.result.isError, false)
    const visible = answer => assert.equal(answer.result.structuredContent.records[0].value, 'private-record')
    visible(await read('first'))
    await withheld(() => retire('first'), () => read('first'), 'unauthenticated')
    visible(await read('sibling'))

    const policy = { ...heldPolicy(), rules: [heldPolicy().rules[0]] }
    assert.equal((await r.adopt(policy)).status, 200)
    const hold = async (jti, name) => {
      const { result } = await read(jti, undefined, name)
      const path = '/agents/api/approvals/' + result._meta['com.runeditrun/approval'].id
      const { revision, summary_sha256 } = (await r.person(path)).body.approval
      return { approve: async () => (await r.person(path + '/approve', { revision, summary_sha256 })).body.approval,
        poll: token => read(token, result.requestState, name) }
    }
    const interrupted = await hold('interrupted')
    during = () => retire('interrupted')
    assert.equal((await interrupted.approve()).state, 'refused')
    assert.equal((await interrupted.poll('fresh')).result.isError, true)
    assert.equal(await db.prepare("SELECT 1 FROM agent_door_approvals WHERE instr(result,'private-record')>0").first(), null)

    const allowed = await hold('original')
    assert.equal((await allowed.approve()).state, 'executed')
    const approved = await allowed.poll('current')
    visible(approved)
    const receipt = approved.result._meta['com.runeditrun/receipt']
    assert.ok(receipt)
    await withheld(() => retire('polling'), () => allowed.poll('polling'), 'unauthenticated')
    const next = await allowed.poll('fresh')
    visible(next)
    assert.deepEqual(next.result._meta['com.runeditrun/receipt'], receipt)
    // A yes that saved no answer has none to hold a later read to. Only a tool that says so is read anew.
    const acknowledged = await hold('acknowledged', 'synthetic.private.read'), undeclared = await hold('undeclared', 'synthetic.private.undeclared')
    for (const held of [acknowledged, undeclared]) assert.equal((await held.approve()).state, 'executed')
    const refusedAsChanged = async held => {
      const { result } = await held.poll('fresh')
      assert.equal(result._meta['com.runeditrun/error'].code, 'approval_evidence_changed')
      assert.ok(!result.structuredContent && !result._meta['com.runeditrun/receipt'] && !JSON.stringify(result).includes('private-record'))
    }
    await refusedAsChanged(undeclared)
    const disclosed = await acknowledged.poll('fresh')
    visible(disclosed)
    assert.ok(disclosed.result._meta['com.runeditrun/receipt'])
    assert.equal(await db.prepare("SELECT 1 FROM agent_door_approvals WHERE json_extract(saved,'$.tool')='synthetic.private.read' AND instr(result,'private-record')>0").first(), null)
    // The yes named the records that were there. One written later waits for its own.
    await db.prepare("INSERT INTO test_records VALUES('two','written-later',1,'internal')").run()
    await refusedAsChanged(acknowledged)
    const again = await allowed.poll('fresh')
    visible(again)
    assert.ok(!JSON.stringify(again).includes('written-later'))
    assert.match(again.result._meta['com.runeditrun/notice'].message, /leaves out 1 record added after the approval/)
    assert.equal((await read('asked-anew')).result._meta['com.runeditrun/approval'].id === receipt.approval_id, false)
    await db.prepare("DELETE FROM test_records WHERE id='two'").run()
    // One that names a record of the answer can take back what it says, so the old answer is not given again.
    await db.prepare("INSERT INTO test_records VALUES('stop','one',1,'internal')").run()
    const taken = (await allowed.poll('fresh')).result
    assert.equal(taken._meta['com.runeditrun/error'].code, 'approval_evidence_changed')
    assert.match(taken.content[0].text, /same call again without requestState/)
    assert.ok(!taken.structuredContent && !JSON.stringify(taken).includes('private-record'))
    await db.prepare("DELETE FROM test_records WHERE id='stop'").run()
    await withheld(() => retire('original'), () => allowed.poll('fresh'), 'approval_authority_lost')
    assert.equal((await allowed.poll('fresh')).result.isError, true)

    // Rows of figures have no id. A row whose words name it comes back with its present figures. One that could be a row
    // nobody approved stays out, and the answer says how many and why.
    const figures = rows => db.prepare("INSERT INTO test_revisions VALUES('figures',?) ON CONFLICT(id) DO UPDATE SET token=excluded.token").bind(JSON.stringify(rows)).run()
    const web = { channel: 'web', orders: 5, sum: { net: 50 } }, shop = { channel: 'shop', orders: 7 }, paid = { state: 'paid', amount: 10 }, more = { state: 'paid', amount: 20 }
    const year = { label: 'All', year: 2025, orders: 90 }, bare = { net: 1 }
    await figures([web, shop, paid, more, year, bare])
    const table = async requestState => (await r.mcp('tools/call', { name: 'synthetic.figures.read', arguments: {}, requestState }, { token: await r.token({ jti: 'figures', exp }) })).result
    const asked = await table(), wait = '/agents/api/approvals/' + asked._meta['com.runeditrun/approval'].id
    const shown = (await r.person(wait)).body.approval
    assert.equal((await r.person(wait + '/approve', { revision: shown.revision, summary_sha256: shown.summary_sha256 })).body.approval.state, 'executed')
    const told = async () => { const { structuredContent, _meta } = await table(asked.requestState); return [structuredContent.rows, _meta['com.runeditrun/notice']?.message] }
    assert.deepEqual(await told(), [[web, shop, paid, more, year, bare], undefined])
    const now = { channel: 'web', orders: 6, sum: { net: 64 }, returns: 1 }
    await figures([now, shop, paid, more, year, bare])
    assert.deepEqual(await told(), [[now, shop, paid, more, year, bare], undefined])
    await figures([now, { channel: 'market', orders: 3 }, paid, { state: 'paid', amount: 30 }, { ...year, year: 2026 }, { net: 2 }])
    const [rows, notice] = await told()
    assert.deepEqual(rows, [now, paid])
    assert.match(notice, /leaves out 4 rows new or changed since the approval.*no id, uri or email/)
    // Two rows with the same words: neither can be told from the other, so only an unchanged one stays.
    await figures([web, { ...web, orders: 9 }])
    assert.deepEqual((await told())[0], [web])

    assert.equal((await r.adopt()).status, 200)
    await withheld(() => db.prepare("INSERT INTO test_grants VALUES(?,'[]')").bind(c.agentId).run(),
      () => read('narrowed'), 'insufficient_scope')
    await db.prepare('DELETE FROM test_grants WHERE agent=?').bind(c.agentId).run()
    await withheld(() => r.person('/agents/api/pause', { paused: true }), () => read('paused'), 'agents_paused')
    assert.equal((await r.person('/agents/api/pause', { paused: false })).status, 200)
    await withheld(async () => {
      const revoked = { agents: [], consents: [c.consent] }
      assert.equal((await r.adopt(undefined, { revoked })).status, 200)
    }, () => read('withdrawn'), 'consent_revoked')
    c.consent = crypto.randomUUID()
    visible(await read('new-consent'))
    await withheld(async () => assert.equal((await r.person('/__stop', {})).status, 200), () => read('stopping'), 'sponsor_unavailable')
    assert.equal((await read('after-stop')).status, 401)
    assert.equal((await r.tool('records.list', {}, { token: r.localToken })).result.isError, false)
  } finally { await r.close() }
}

export async function proveFixedRead() {
  const r = await runtime({ aggregateRead: 'report' })
  try {
    const { db } = r
    const doc = heldPolicy()
    doc.rules = [{ ...doc.rules[0], seed: 'synthetic', max_per_day: 2 }, { id: 'closed', class: '*', do: 'blocked' }]
    assert.equal((await r.adopt(doc)).status, 200)
    await r.person('/__client-grant', { clientId: 'rer-agent-conformance', granted: true })
    await db.prepare("INSERT INTO test_records VALUES('1','opening',1,'internal'),('2','later',1,'internal')").run()
    const read = async requestState => (await r.mcp('tools/call', { name: 'synthetic.report.page', arguments: {}, requestState })).result
    const approve = async held => {
      const path = '/agents/api/approvals/' + held._meta['com.runeditrun/approval'].id
      const { revision, summary_sha256 } = (await r.person(path)).body.approval
      assert.equal((await r.person(path + '/approve', { revision, summary_sha256 })).body.approval.state, 'executed')
    }
    const held = await read()
    await approve(held)
    const page = await read(held.requestState)
    assert.equal(page.structuredContent.value, 'opening')
    assert.equal(page.structuredContent.continuation, await db.prepare('SELECT decision_id FROM agent_door_usage').first('decision_id'))
    assert.equal((await read())._meta['com.runeditrun/error'].code, 'policy_blocked')
    const withheld = async () => {
      const retry = await read(held.requestState)
      assert.equal(retry._meta['com.runeditrun/error'].code, 'approval_evidence_changed')
      assert.ok(!retry.structuredContent && !retry._meta['com.runeditrun/receipt'])
    }
    await db.prepare("INSERT INTO test_revisions VALUES('format','changed')").run()
    await withheld()
    await db.prepare('DELETE FROM test_revisions').run()
    assert.deepEqual((await read(held.requestState)).structuredContent, page.structuredContent)
    await db.prepare("UPDATE test_records SET value='changed' WHERE id='2'").run()
    await withheld()
    assert.equal(await db.prepare('SELECT count(*) n FROM agent_door_usage').first('n'), 1)
    assert.equal((await r.person('/agents/api/audit')).body.differs_from_policy, 0)

    // A report of figures is presented as it stands now: its changed rows are the same rows, not records added later.
    assert.equal((await r.adopt({ ...doc, rules: [heldPolicy().rules[0]] })).status, 200)
    const live = async requestState => (await r.mcp('tools/call', { name: 'synthetic.report.page', arguments: { live: true }, requestState })).result
    const figures = await live()
    await approve(figures)
    await db.prepare("INSERT INTO test_records VALUES('3','newest',1,'internal')").run()
    const present = await live(figures.requestState)
    assert.deepEqual([present.structuredContent.total, present.structuredContent.groups], [3, [{ name: 'All records', records: 3 }]])
    assert.equal(present._meta['com.runeditrun/notice'], undefined)
    assert.equal(present._meta['com.runeditrun/receipt'].approval_id, figures._meta['com.runeditrun/approval'].id)

    // Under Pause the owner's record still says how much a refused read asked for, and the agent hears only of the
    // Pause, also when the size cannot be told. A refused write keeps no computed facts.
    assert.equal((await r.person('/agents/api/pause', { paused: true })).status, 200)
    const paused = async answer => {
      assert.equal(answer._meta['com.runeditrun/error'].code, 'agents_paused')
      assert.ok(!JSON.stringify(answer).includes('measure'))
      const { tool, code, classes, resource } = (await r.person('/agents/api/audit')).body.rows.at(-1)
      return { tool, code, classes: classes.map(item => [item.class, item.facts.measure]), resource }
    }
    const report = { tool: 'synthetic.report.page', code: 'agents_paused' }
    assert.deepEqual(await paused(await live()), { ...report, classes: [['sensitive', 3]], resource: { kind: 'report', id: 'opening' } })
    assert.deepEqual(await paused((await r.tool('records.erase', { id: '1', idempotency_key: 'paused' })).result),
      { tool: 'synthetic.records.erase', code: 'agents_paused', classes: [], resource: null })
    await db.prepare('DELETE FROM test_records').run()
    assert.deepEqual(await paused(await live()), { ...report, classes: [], resource: { kind: 'report', id: 'opening' } })
  } finally { await r.close() }
}
