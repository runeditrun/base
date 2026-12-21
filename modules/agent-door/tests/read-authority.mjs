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
    const read = async (jti, requestState) => r.mcp('tools/call',
      { name: 'synthetic.records.list', arguments: {}, requestState }, { token: await r.token({ jti, exp }) })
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
    const hold = async jti => {
      const { result } = await read(jti)
      const path = '/agents/api/approvals/' + result._meta['com.runeditrun/approval'].id
      const { revision, summary_sha256 } = (await r.person(path)).body.approval
      return { approve: async () => (await r.person(path + '/approve', { revision, summary_sha256 })).body.approval,
        poll: token => read(token, result.requestState) }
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
    await withheld(() => retire('original'), () => allowed.poll('fresh'), 'approval_authority_lost')
    assert.equal((await allowed.poll('fresh')).result.isError, true)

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
