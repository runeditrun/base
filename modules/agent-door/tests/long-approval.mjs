import assert from 'node:assert/strict'
import { heldPolicy, renewalEnvelope } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

const DAY = 86400000
const error = answer => answer.result?._meta?.['com.runeditrun/error']?.code ?? answer.error?.data.code

/** The person has 30 days to answer. The five-minute bearer that asked, the policy envelopes renewed in between
 * and a policy that still allows the action never end a request. A No, Stop and withdrawn access do. */
export async function proveLongApproval() {
  const r = await runtime({ mutationReplay: true })
  try {
    const { c, db } = r, start = c.now
    const held = { ...heldPolicy(), rules: [{ ...heldPolicy().rules[0], wait: 'P30D' }] }
    let cookie = c.person.cookie, envelope
    const adopt = async (document, options) => {
      const answer = await r.adopt(document, options)
      assert.equal(answer.status, 200, JSON.stringify(answer.body))
      envelope = answer.payload
    }
    const renew = async () => {
      const next = await renewalEnvelope(c, envelope)
      assert.equal((await r.post('/api/rer/agent-policy', { policy: next.policy })).status, 200)
      envelope = next.payload
    }
    const day = async count => {
      await r.setNow(start + count * DAY)
      cookie = await r.signIn(c.person.email)
    }
    // Every bearer lasts five minutes and carries a consent of its own, as Business issues them.
    const bearer = claims => r.token({ consent: crypto.randomUUID(), ...claims })
    const ask = async (id, claims, tool = 'records.guarded') => {
      const args = { id, ...(tool === 'records.erase' ? {} : { value: 'ok' }), idempotency_key: id }
      const call = async token => r.tool(tool, args, { token })
      const meta = (await call(await bearer(claims))).result._meta['com.runeditrun/approval']
      const path = '/agents/api/approvals/' + meta.id
      const decide = async action => {
        const view = (await r.person(path, undefined, { cookie })).body.approval
        const answer = await r.person(`${path}/${action}`, { revision: view.revision, summary_sha256: view.summary_sha256 }, { cookie })
        return answer.body.approval ?? answer.body
      }
      return { id: meta.id, expires: Date.parse(meta.expires_at), approve: () => decide('approve'), reject: () => decide('reject'),
        poll: async claims => call(await bearer(claims)) }
    }
    const ran = async id => db.prepare('SELECT count(*) AS n FROM test_effects WHERE id=?').bind(id).first('n')

    await adopt(held)
    const consent = crypto.randomUUID(), jti = crypto.randomUUID(), exp = Math.floor(start / 1000) + 300
    const next = await ask('next'), month = await ask('month'), late = await ask('late'), no = await ask('no')
    const withdrawn = await ask('withdrawn', { consent }), retired = await ask('retired', { jti, exp })
    const agent = await ask('agent', { act: { sub: 'other', name: 'Other' } })
    const erase = await ask('month', { act: { sub: 'eraser', name: 'Eraser' } }, 'records.erase')
    const read = async requestState => r.mcp('tools/call', { name: 'synthetic.records.list', arguments: {}, requestState }, { token: await bearer() })
    const listing = (await read()).result
    assert.equal(next.expires, start + 30 * DAY)

    await day(1)
    // An envelope that is late costs the person a second try, not the request.
    assert.equal((await next.approve()).code, 'policy_unavailable')
    await renew()
    assert.equal((await next.poll()).result._meta['com.runeditrun/approval'].id, next.id)
    assert.equal((await next.approve()).state, 'executed')
    assert.equal((await next.approve()).state, 'executed')
    const receipt = (await next.poll()).result._meta['com.runeditrun/receipt']
    assert.equal(receipt.approval_id, next.id)
    // Another bearer of the agent with fewer rights learns that the work is done, and does not get the answer or run it again.
    const fewer = await next.poll({ scope: 'records:write' })
    assert.deepEqual([error(fewer), fewer.result.structuredContent], ['insufficient_scope', undefined])
    assert.match(fewer.result.content[0].text, /already ran, and nothing ran again/)
    assert.deepEqual((await next.poll()).result._meta['com.runeditrun/receipt'], receipt)
    assert.equal(await ran('next'), 1)
    const listed = '/agents/api/approvals/' + listing._meta['com.runeditrun/approval'].id
    const { revision, summary_sha256 } = (await r.person(listed, undefined, { cookie })).body.approval
    assert.equal((await r.person(listed + '/approve', { revision, summary_sha256 }, { cookie })).body.approval.state, 'executed')
    assert.equal((await read(listing.requestState)).result.structuredContent.records[0].id, 'next', 'a later bearer collects the approved read')

    assert.equal((await no.reject()).state, 'rejected')
    assert.equal((await no.approve()).state, 'rejected')
    const iat = Math.floor(c.now / 1000)
    const revocation = await r.sign('rer-agent-access-revocation+jwt', { iss: c.signer.issuer, aud: c.origin,
      installation_id: c.signer.installationId, business: c.business, token_id: jti, token_exp: exp, iat, exp: iat + 200 })
    assert.equal((await r.post('/api/rer/agent-access/revoke', { revocation })).status, 200)
    // The company changes its policy while requests wait: what it now blocks does not run, the rest still can.
    const revoked = { agents: ['other'], consents: [consent] }
    const changed = { ...held, rules: [...held.rules, { id: 'no-deletion', class: 'destructive', do: 'blocked' }] }
    await adopt(changed, { revoked })
    for (const lost of [withdrawn, agent, retired]) assert.equal((await lost.approve()).code, 'approval_authority_lost')
    assert.equal((await erase.approve()).code, 'policy_blocked')
    assert.equal((await month.poll()).result._meta['com.runeditrun/approval'].id, month.id)
    assert.deepEqual((await next.poll()).result._meta['com.runeditrun/receipt'], receipt)

    await day(15)
    await renew()
    await day(29)
    await renew()
    assert.equal((await month.approve()).state, 'executed')
    assert.equal((await month.poll()).result.structuredContent.id, 'month')
    assert.equal(await ran('month'), 1)
    const stopped = await ask('stopped')
    await day(31)
    await renew()
    assert.equal((await late.approve()).code, 'approval_expired')
    assert.equal(error(await late.poll()), 'approval_expired')
    assert.equal((await r.person('/__stop', {}, { cookie })).status, 200)
    assert.equal((await stopped.approve()).code, 'sponsor_unavailable')
    for (const id of ['late', 'no', 'withdrawn', 'retired', 'agent', 'stopped']) assert.equal(await ran(id), 0, id)
    assert.equal((await r.person('/agents/api/audit', undefined, { cookie })).body.differs_from_policy, 0)
  } finally { await r.close() }
}
