import assert from 'node:assert/strict'
import { heldPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

export async function stageRuntime() {
  const attempts = []
  let intercept
  const r = await runtime({ queueContext: { stages: true }, companyPolicy: true,
    async outboundService(request) {
      const identity = await request.json()
      const step = new URL(request.url).pathname.slice(1)
      if (step === 'attempt') attempts.push(identity)
      const response = await intercept?.(step, identity)
      return response ?? Response.json({ identity, receipt: crypto.randomUUID() })
    } })
  try {
    const { c, db } = r
    await db.prepare(`CREATE TABLE test_source(id TEXT PRIMARY KEY, version INTEGER, owner TEXT, subject TEXT,
      sponsor_version INTEGER, review TEXT, decision TEXT, mark INTEGER, erasing INTEGER DEFAULT 0, settled INTEGER DEFAULT 0)`).run()
    await db.prepare(`CREATE TABLE test_queue(operation TEXT PRIMARY KEY, decision TEXT UNIQUE, approval TEXT UNIQUE,
      runner TEXT UNIQUE, seq INTEGER, target TEXT, version INTEGER, attempted INTEGER DEFAULT 0, receipt TEXT UNIQUE,
      UNIQUE(target))`).run()
    await db.prepare('CREATE TABLE test_history(runner TEXT, step TEXT, PRIMARY KEY(runner,step))').run()
    assert.equal((await r.adopt(heldPolicy())).status, 200)
    const source = (await r.tool('records.list', {})).result._meta
    const review = source['com.runeditrun/review'].id
    const mark = async action => {
      const reply = await r.person('/agents/api/reviews/' + review + '/' + action, {})
      assert.equal(reply.status, 200)
      return reply.body.review.version
    }
    let version = await mark('reviewed')
    const policy = { ...heldPolicy(), rules: heldPolicy().rules.slice(0, 1) }
    const adopt = async options => assert.equal((await r.adopt(policy, { revision: 2, ...options })).status, 200)
    await adopt()
    const open = async (id, exp = Math.floor(c.now / 1000) + 250) => {
      const jti = crypto.randomUUID()
      await r.db.prepare(`INSERT INTO test_source(id,version,owner,subject,sponsor_version,review,decision,mark)
        SELECT ?,7,o.id,b.owner_id,o.version,?,?,? FROM oa_operators o,bs_settings b WHERE o.role='owner'`)
        .bind(id, review, source['com.runeditrun/decision'].id, version).run()
      const poll = async token => (await r.tool('queue.stage', { id, expected_revision: 7, idempotency_key: id }, { token })).result
      const answer = await poll(await r.token({ jti, exp }))
      const meta = answer?._meta['com.runeditrun/approval']
      assert.ok(meta, answer?._meta['com.runeditrun/error']?.code)
      const path = '/agents/api/approvals/' + meta.id
      const view = async () => (await r.person(path)).body.approval
      const { revision, summary_sha256, decision_id } = await view()
      const approve = async () => (await r.person(path + '/approve', { revision, summary_sha256 })).body.approval
      const retire = async () => {
        const iat = Math.floor(c.now / 1000)
        const revocation = await r.sign('rer-agent-access-revocation+jwt', { iss: c.signer.issuer, aud: c.origin,
          installation_id: c.signer.installationId, business: c.business, token_id: jti, token_exp: exp, iat, exp: iat + 200 })
        const reply = await r.post('/api/rer/agent-access/revoke', { revocation })
        assert.equal(reply.status, 200)
        await reply.body.cancel()
      }
      const read = async () => r.db.prepare(`SELECT t.settled,q.attempted,q.receipt IS NOT NULL AS observed,
        (SELECT count(*) FROM test_history WHERE runner=q.runner) AS history,
        (SELECT count(*) FROM agent_door_events WHERE uri='synthetic://record/'||t.id) AS events,
        json_extract(a.saved,'$.nativeCommitted') IS NOT NULL AS final
        FROM test_source t JOIN agent_door_approvals a ON a.id=? LEFT JOIN test_queue q ON q.approval=a.id WHERE t.id=?`).bind(meta.id, id).first()
      return { id, decision_id, view, poll, approve, retire, read, meta, jti }
    }
    return { r, attempts, open, adopt, edge: fn => { intercept = fn }, remark: async () => { await mark('flag'); version = await mark('reviewed') } }
  } catch (err) { await r.close(); throw err }
}

export async function proveStages() {
  const { r, open, attempts, edge, remark } = await stageRuntime()
  try {
    const valid = await open('valid')
    assert.equal((await valid.approve()).state, 'executed')
    await valid.retire()
    assert.equal((await valid.poll()).structuredContent.id, 'valid')
    assert.deepEqual(await valid.read(), { settled: 1, attempted: 1, observed: 1, history: 3, events: 1, final: 1 })
    const paused = await open('paused')
    edge(async step => {
      if (step !== 'before') return
      for (const paused of [true, false]) assert.equal((await r.person('/agents/api/pause', { paused })).status, 200)
    })
    assert.equal((await paused.approve()).code, 'approval_authority_lost')
    assert.deepEqual(await paused.read(), { settled: 0, attempted: null, observed: 0, history: 0, events: 0, final: 0 })
    const stale = await open('stale')
    edge(async step => { if (step === 'queued') await remark() })
    assert.equal((await stale.approve()).state, 'uncertain')
    assert.deepEqual(await stale.read(), { settled: 0, attempted: 0, observed: 0, history: 1, events: 0, final: 0 })
    const late = await open('late')
    edge(async step => { if (step === 'attempt') await late.retire() })
    assert.equal((await late.approve()).state, 'uncertain')
    assert.equal((await late.poll())._meta['com.runeditrun/error'].code, 'approval_uncertain')
    assert.equal((await late.approve()).state, 'uncertain')
    assert.deepEqual(await late.read(), { settled: 0, attempted: 1, observed: 1, history: 2, events: 0, final: 0 })
    // A different public key cannot replace an outstanding command.
    const other = await r.tool('queue.stage', { id: late.id, expected_revision: 7, idempotency_key: 'other' })
    const path = '/agents/api/approvals/' + other.result._meta['com.runeditrun/approval'].id
    const { revision, summary_sha256 } = (await r.person(path)).body.approval
    assert.equal((await r.person(path + '/approve', { revision, summary_sha256 })).body.approval.state, 'refused')
    assert.deepEqual(attempts.map(identity => identity[5]), ['valid', 'late'])
  } finally { await r.close() }
}
