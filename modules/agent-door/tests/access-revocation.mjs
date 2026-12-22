import assert from 'node:assert/strict'
import { runtime } from './runtime.mjs'
import { heldPolicy, signJws } from '../conformance/crypto.mjs'

export async function proveAccessRevocation(r) {
  const { c } = r
  const iat = Math.floor(c.now / 1000)
  const tokenId = crypto.randomUUID(), exp = iat + 300
  const first = await r.token({ jti: tokenId, exp })
  const sibling = await r.token({ exp })
  const read = token => r.tool('records.list', {}, { token })
  const route = '/api/rer/agent-access/revoke'
  const typ = 'rer-agent-access-revocation+jwt'
  const claims = { iss: c.signer.issuer, aud: c.origin, business: c.business,
    installation_id: c.signer.installationId, token_id: tokenId, token_exp: exp, iat, exp }
  const post = token => r.post(route, { revocation: token })
  assert.equal((await read(first)).result.isError, false)
  assert.equal((await read(sibling)).result.isError, false)
  const foreign = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  for (const command of [
    await signJws(foreign.privateKey, c.signer.kid, typ, claims), first, 'invalid',
    ...await Promise.all([{ aud: c.signer.issuer }, { iss: c.origin }, { business: 'other-business' },
      { installation_id: 'other-installation' }, { iat: iat + 60 }, { exp: iat }, { exp: iat + 301 },
      { token_exp: iat - 31 * 86400 }, { token_exp: 'tomorrow' }, { token_id: [] }].map(fields => r.sign(typ, { ...claims, ...fields }))),
  ]) assert.equal((await post(command)).ok, false)
  assert.equal((await read(first)).result.isError, false)
  const command = await r.sign(typ, claims)
  for (const answer of await Promise.all([post(command), post(command)])) {
    assert.equal(answer.status, 200)
    assert.deepEqual(await answer.json(), { business: c.business, installation_id: c.signer.installationId, token_id: tokenId, revoked: true })
  }
  assert.equal((await post(await r.sign(typ, { ...claims, token_exp: exp - 1 }))).ok, false)
  assert.equal((await read(first)).status, 401)
  assert.equal((await read(sibling)).result.isError, false)
  await proveBearerWrites()
}

// The only intercepted edge is a fetch after preparing the statement inside run.
async function proveBearerWrites() {
  const reached = []
  const r = await runtime({ queueContext: { bearerWrite: true }, async outboundService(request) {
    const id = new URL(request.url).pathname.slice(1)
    reached.push(id)
    if (id === 'remarked') {
      await mark('flag')
      const next = await mark('reviewed')
      assert.deepEqual(next, { ...first, version: first.version + 2 })
    }
    if (id === 'retired') await retire(jti)
    if (id === 'expired') await new Promise(resolve => setTimeout(resolve, expires * 1000 - Date.now() + 30))
    return new Response(null)
  } })
  const { c, db } = r
  const iat = Math.floor(c.now / 1000), exp = iat + 180, jti = crypto.randomUUID()
  let expires, pathToReview, first
  const mark = async action => {
    const response = await r.person(pathToReview + action, {})
    assert.equal(response.status, 200)
    return response.body.review
  }
  const retire = async (tokenId, tokenExpiry = exp) => {
    const revocation = await r.sign('rer-agent-access-revocation+jwt', {
      iss: c.signer.issuer, aud: c.origin, business: c.business, installation_id: c.signer.installationId,
      token_id: tokenId, token_exp: tokenExpiry, iat, exp,
    })
    const answer = await r.post('/api/rer/agent-access/revoke', { revocation })
    assert.equal(answer.status, 200)
    await answer.body.cancel()
  }
  try {
    assert.equal((await r.adopt(heldPolicy())).status, 200)
    const source = (await r.tool('records.list', {})).result._meta
    const review = source['com.runeditrun/review'].id
    pathToReview = '/agents/api/reviews/' + review + '/'
    first = await mark('reviewed')
    await db.prepare('CREATE TABLE test_required_review(id TEXT PRIMARY KEY, decision TEXT)').run()
    await db.prepare('INSERT INTO test_required_review VALUES(?,?)').bind(review, source['com.runeditrun/decision'].id).run()
    assert.equal((await r.adopt()).status, 200)
    const siblingId = crypto.randomUUID()
    const token = await r.token({ jti, exp }), sibling = await r.token({ jti: siblingId, exp })
    const write = (id, token) => r.tool('queue.prepare', { id, idempotency_key: id }, { token })
    assert.equal((await write('unscoped', await r.token({ scope: 'records:read' }))).status, 403)
    const stale = await write('remarked', token)
    assert.equal(stale.result._meta['com.runeditrun/error'].code, 'write_refused')
    await db.prepare("CREATE TRIGGER fail_job BEFORE INSERT ON test_jobs WHEN NEW.id='rollback' BEGIN SELECT RAISE(ABORT,'job refused'); END").run()
    const failed = await write('rollback', token)
    assert.equal(failed.error.data.code, 'execution_failed')
    const good = await write('valid', token)
    assert.equal(good.result.isError, false)
    const retired = await write('retired', token)
    assert.equal(retired.result._meta['com.runeditrun/error'].code, 'write_refused')
    assert.equal((await write('retry', token)).status, 401)
    // Admission and the native write must both match the original expiry.
    await retire(siblingId, exp - 1)
    const other = await write('sibling', sibling)
    assert.equal(other.result.isError, false)
    const dispatched = await r.person('/__queue', { id: 'valid' })
    assert.equal(dispatched.body.outcome, 'done')

    // The Worker's clock stays at admission. D1 must enforce expiry itself.
    expires = Math.floor(Date.now() / 1000) + 2
    const short = await r.token({ exp: expires })
    const expired = await write('expired', short)
    assert.equal(expired.result._meta['com.runeditrun/error'].code, 'write_refused')
    assert.deepEqual(reached, ['remarked', 'rollback', 'valid', 'retired', 'sibling', 'expired'])

    const policy = heldPolicy()
    policy.rules = [policy.rules[0]]
    assert.equal((await r.adopt(policy)).status, 200)
    const heldId = crypto.randomUUID(), heldToken = await r.token({ jti: heldId, exp })
    const held = await write('held', heldToken)
    const path = '/agents/api/approvals/' + held.result._meta['com.runeditrun/approval'].id
    const view = await r.person(path)
    const { revision, summary_sha256 } = view.body.approval
    await retire(heldId)
    assert.equal((await write('held', heldToken)).status, 401)
    await r.setNow(exp * 1000)
    assert.equal((await write('held', heldToken)).status, 401)
    const approved = await r.person(path + '/approve', { revision, summary_sha256 })
    assert.equal(approved.body.approval.code, 'approval_authority_lost')
    const fresh = await r.token(), replay = await write('held', fresh)
    assert.equal(replay.result._meta['com.runeditrun/error'].code, 'approval_authority_lost')
    const allowed = await write('allowed', fresh)
    const currentPath = '/agents/api/approvals/' + allowed.result._meta['com.runeditrun/approval'].id
    const current = (await r.person(currentPath)).body.approval
    const accepted = await r.person(currentPath + '/approve', { revision: current.revision, summary_sha256: current.summary_sha256 })
    assert.equal(accepted.body.approval.state, 'executed')
    assert.equal((await r.person('/__stop', {})).status, 200)
    assert.equal((await write('stopped', fresh)).status, 401)
    assert.deepEqual(reached, ['remarked', 'rollback', 'valid', 'retired', 'sibling', 'expired', 'allowed'])

    for (const table of ['test_records', 'test_jobs', 'test_effects']) {
      const rows = await db.prepare('SELECT id FROM ' + table + ' ORDER BY id').all()
      assert.deepEqual(rows.results.map(row => row.id), table === 'test_effects' ? ['valid'] : ['allowed', 'sibling', 'valid'])
    }
    const events = await db.prepare("SELECT uri FROM agent_door_events WHERE json_extract(event,'$.type')='record.saved' ORDER BY sequence").all()
    assert.deepEqual(events.results.map(row => row.uri), ['valid', 'sibling', 'allowed'].map(id => 'synthetic://record/' + id))
    const artifacts = [stale, failed, good, retired, other, dispatched, expired, held, view, approved, replay]
    for (const table of ['agent_door_calls', 'agent_door_audit', 'agent_door_approvals', 'agent_door_events', 'agent_door_reviews', 'agent_door_usage', 'test_records', 'test_jobs', 'test_effects', 'test_callbacks']) {
      artifacts.push((await db.prepare('SELECT * FROM ' + table).all()).results)
    }
    const json = JSON.stringify(artifacts)
    for (const key of ['businessAuthority', jti, siblingId, heldId]) assert.ok(!json.includes(key), 'token identity escaped into a tool or door artifact')
    const denials = JSON.stringify((await db.prepare('SELECT * FROM agent_door_access_revocations').all()).results)
    for (const value of [token, sibling, short, heldToken, fresh]) assert.ok(!json.includes(value) && !denials.includes(value), 'bearer escaped')
  } finally { await r.close() }
}
