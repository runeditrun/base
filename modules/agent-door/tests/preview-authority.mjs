import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { importDoorSchema } from '../../import-kit/src/door/schema.ts'
import { specialistKeyPath } from '../../specialist-events/challenge.ts'
import { autonomousPolicy, policyEnvelope, signJws } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

const algorithm = { name: 'ECDSA', namedCurve: 'P-256' }
const makeSigner = async kid => {
  const pair = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify'])
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const binding = { issuer: 'https://preview.invalid', kid, publicJwk: { kty, crv, x, y }, actions: ['recent', 'hold'] }
  return { binding, sign: (type, claims) => signJws(pair.privateKey, kid, type, claims) }
}

export async function provePreviewAuthority(t, ordinary) {
  const r = await runtime({ preview: true, installer: true })
  t.after(() => r.close())
  const { c, db } = r
  const { issuer, installationId, kid } = c.signer
  const { origin, business, person: { sub: owner_id } } = c
  const seconds = () => Math.floor(c.now / 1000)
  const native = await db.prepare('SELECT claim_id FROM oa_bootstrap').first('claim_id')
  const schema = await readFile(new URL('../../specialist-events/schema.sql', import.meta.url), 'utf8')
  for (const sql of schema.trim().split(';').filter(s => s.trim())) await db.prepare(sql).run()
  await db.prepare(importDoorSchema.find(sql => sql.includes('CREATE TABLE IF NOT EXISTS ik_door_revoked_keys'))).run()
  await db.prepare('CREATE TABLE test_verification(issuer,appOrigin,installationId,business,nativeOwnerId,verifiedAt)').run()
  const verify = async time => db.batch([db.prepare('DELETE FROM test_verification'),
    db.prepare('INSERT INTO test_verification VALUES(?,?,?,?,?,?)').bind(issuer, origin, installationId, business, native, time)])
  const first = await makeSigner('preview-a'), second = await makeSigner('preview-b')
  const claim = (generation, signer = first) => ({ v: 1, generation, owner_id, binding: signer?.binding ?? null })
  const use = async (generation, signer = first, action = 'recent') => {
    const proof = await signer.sign('synthetic-preview+jwt', { iss: signer.binding.issuer, action, generation, business, owner_id })
    return (await r.post('/__preview', { action, proof })).json()
  }
  let verifier
  const path = '/api/rer/agent-policy'
  const send = async (preview_authority, { status = 200, code, ack, target = path, document = autonomousPolicy(), ...options } = {}) => {
    const { policy, payload } = await policyEnvelope(c, document, { preview_authority, ...options })
    const response = await r.post(target, { policy })
    const signature = response.headers.get('RER-Policy-Signature')
    const body = await response.text()
    assert.equal(response.status, status)
    if (status !== 200) {
      assert.equal(signature, null)
      assert.equal(JSON.parse(body).code, code ?? (status === 409 ? 'policy_stale' : 'policy_invalid'))
      return
    }
    c.seq = payload.seq
    c.revision = payload.revision
    const expected = { seq: c.seq, revision: c.revision }
    if (ack !== undefined) expected.preview_generation = ack
    const answer = JSON.parse(body)
    assert.deepEqual(Object.keys(answer).sort(), ['adopted', 'door'])
    assert.deepEqual(answer.adopted, expected)
    assert.deepEqual(Object.keys(answer.door), ['classes'])
    assert.ok(!body.includes(owner_id) && !body.includes('publicJwk') && !body.includes('preview_authority'))
    if (ack === undefined) assert.equal(signature, null)
    else {
      assert.ok(signature && /^[A-Za-z0-9_-]{86}$/.test(signature))
      const valid = (token, bytes) => crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier,
        Buffer.from(signature, 'base64url'), Buffer.from(`rer-agent-policy-adoption/1\n${createHash('sha256').update(token).digest('base64url')}\n${bytes}`))
      assert.ok(await valid(policy, body))
      assert.ok(!await valid(policy, body + ' '))
      assert.ok(!await valid(policy + 'x', body))
    }
    return { policy, payload }
  }

  // The other paired seed has its own established signer but no preview adapter.
  const disabled = await ordinary.adopt(undefined, { preview_authority: { ...claim(1), owner_id: ordinary.c.person.sub } })
  assert.equal(disabled.status, 200)
  assert.deepEqual(disabled.body.adopted, { seq: ordinary.c.seq, revision: ordinary.c.revision })
  await send(undefined)
  await send({ v: 2, opaque: 'future-metadata' })
  assert.ok(!(await db.prepare('SELECT envelope FROM agent_door_state').first('envelope')).includes('future-metadata'))
  await send(claim(1), { seq: c.seq, revision: c.revision }) // Signed and delivered, but no installation verification.
  assert.equal(await use(1), null)
  await verify((seconds() - 2) * 1000)
  await send(claim(2)) // No established installation signer.
  assert.equal(await use(2), null)
  const jti = crypto.randomUUID(), iat = seconds()
  const challenge = await r.sign('rer-specialist-event-key+jwt', { iss: issuer, aud: origin + specialistKeyPath, sub: installationId, business, jti, iat, exp: iat + 120 })
  const key = await (await r.post(specialistKeyPath, {}, { authorization: 'Bearer ' + challenge })).json()
  assert.equal(key.challenge, jti)
  verifier = await crypto.subtle.importKey('jwk', key.key, algorithm, false, ['verify'])
  assert.equal(await use(2), null, 'verification alone cannot activate an earlier delivery')
  await send(claim(2))
  await send({ ...claim(3), owner_id: 'another' })
  assert.equal(await use(3), null)
  await db.prepare("UPDATE test_verification SET nativeOwnerId='wrong-native-owner'").run()
  await send(claim(4))
  assert.equal(await use(4), null)
  await verify((seconds() - 2) * 1000)

  const ordinaryKey = await crypto.subtle.exportKey('jwk', c.ring.publicKey)
  const { binding } = first
  for (const bad of [
    claim(0), claim(-1), claim(2.5), claim(Number.MAX_SAFE_INTEGER + 1), { ...claim(5), extra: true },
    ...[{ actions: ['hold'] }, { actions: ['recent', 'hold', 'write'] }, { issuer: '' }, { kid }, { kid: r.installer.kid },
      { publicJwk: { ...binding.publicJwk, d: 'forbidden' } }, { publicJwk: { ...binding.publicJwk, ext: true } },
      { publicJwk: { ...binding.publicJwk, x: 'A'.repeat(43) } },
      { publicJwk: { ...binding.publicJwk, x: ordinaryKey.x, y: ordinaryKey.y } },
    ].map(patch => ({ ...claim(5), binding: { ...binding, ...patch } })),
  ]) await send(bad, { status: 400 })
  for (const patch of [{ iat: iat + 1 }, { exp: iat }, { exp: iat + 901 }, { iss: origin }, { aud: issuer }, { sub: 'other' }])
    await send(claim(5), { ...patch, status: 400 })

  // Keep the ordinary sequence, revision and clock fixed through enrollment,
  // rotation and withdrawal. Exercise both reused and freshly signed evidence.
  const baseline = await send(undefined, { exp: iat + 900 })
  const same = { seq: c.seq, revision: c.revision }
  const revisionType = 'rer-agent-policy-revision+jwt'
  const claims = JSON.parse(Buffer.from(baseline.payload.revision_signature.split('.')[1], 'base64url').toString())
  const resign = () => r.sign(revisionType, { document_sha256: claims.document_sha256, revision: claims.revision, business })
  await send(undefined, { ...same, status: 409 })
  await send({ v: 2, generation: 99 }, { ...same, status: 409 })
  const adopted = await send(claim(5), { ...same, ack: 5, exp: iat + 900 })
  const event = await db.prepare('SELECT event FROM agent_door_events ORDER BY sequence DESC LIMIT 1').first('event')
  assert.equal(JSON.parse(event).type, 'policy.adopted')
  assert.ok(!event.includes('preview') && !event.includes(owner_id))
  assert.equal(await use(5), 5)
  assert.equal(await use(5, first, 'hold'), 5)
  assert.equal(await use(5, first, 'write'), null)
  assert.equal((await r.post(path, { policy: adopted.policy })).status, 409)
  assert.equal((await r.post(path, { policy: await first.sign('rer-agent-policy+jwt', adopted.payload) })).status, 400)
  assert.equal((await r.post(path, { policy: adopted.policy, preview_generation: 6 })).status, 400)
  const rotation = claim(6, second)
  const foreign = await makeSigner(kid)
  for (const revision_signature of [
    await foreign.sign(revisionType, claims),
    await r.sign(revisionType, { ...claims, revision: claims.revision + 1 }),
  ]) await send(rotation, { ...same, revision_signature, status: 400, code: 'policy_revision_invalid' })
  const changed = autonomousPolicy()
  changed.rules[0].do = 'blocked'
  for (const patch of [
    { iat: iat - 1 }, { seq: c.seq - 1 }, { paused: true }, { revision: c.revision + 1 },
    { revoked: { agents: [c.agentId], consents: [] } }, { document: changed },
    { business: 'other', revision_signature: await r.sign(revisionType, { ...claims, business: 'other' }) },
    { revision_signature: await r.sign(revisionType, { ...claims, extra: true }) },
  ]) await send(rotation, { ...same, ...patch, status: 409 })
  await send(rotation, { ...same, exp: iat, status: 400 })
  await send(claim(5, second), { ...same, status: 409 })
  await send(claim(4), { ...same, status: 409 })
  assert.equal(await use(5), 5)
  await send(rotation, { ...same, revision_signature: await resign(), ack: 6 })
  assert.equal(await use(6, first), null)
  assert.equal(await use(6, second), 6)
  await send(claim(7, null), { ...same, ack: 7 })
  assert.equal(await use(6, second), null)
  await send(claim(7, null), { ...same, status: 409 })
  await r.setNow(c.now + 1000)
  await send(rotation, { ...same, status: 409 })
  await send(claim(7), { ...same, status: 409 })
  await send(claim(7, null), { ...same, revision_signature: await resign(), ack: 7 })
  await send(claim(8), { ...same, iat, status: 409 })
  await r.setNow(c.now + 1000)
  await send(undefined, same)
  await send(rotation, { status: 409 })
  await send(claim(7), { status: 409 })
  await r.setNow(c.now + 1000)
  await send(undefined, { ...same, revision_signature: await resign(), status: 409 })
  await send(undefined, same)
  await r.setNow(c.now + 1000)
  await send(claim(8), { ...same, revision_signature: await resign(), ack: 8 })
  await r.setNow(c.now + 1000)
  await send(claim(8), { ...same, revision_signature: await resign(), ack: 8 })
  assert.equal(await use(8), 8)
  await r.setNow(c.now + 1000)
  await send({ v: 42, generation: 99 }, same)
  assert.equal(await use(8), null)
  await send(claim(8))
  assert.equal(await use(8), null)

  await send(claim(9), { ack: 9 })
  assert.equal(await use(9), 9)
  await r.person('/agents/api/pause', { paused: true })
  assert.equal(await use(9), null)
  await r.person('/agents/api/pause', { paused: false })
  await send(claim(9), { paused: true })
  assert.equal(await use(9), null)
  await send(claim(9), { ack: 9, exp: seconds() + 1 })
  await r.setNow(c.now + 1000)
  assert.equal(await use(9), null, 'expiry without a withdrawal')
  await send(claim(9), { ack: 9 })
  await r.setBusinessStopped('throwing')
  assert.equal(await use(9), null)
  await r.setBusinessStopped('native')
  assert.equal(await use(9), 9)
  await db.prepare('DELETE FROM test_verification').run()
  assert.equal(await use(9), null, 'disconnected without a delivery')
  await verify(seconds() * 1000)
  assert.equal(await use(9), null)
  await send(claim(9))
  assert.equal(await use(9), null, 'renewal cannot enroll a new verification')
  await send(claim(10), { iat: seconds() - 1 })
  assert.equal(await use(10), null, 'a delayed enrollment predating verification is ineligible')
  await send(claim(11), { ack: 11 })
  await r.post('/__allowlist', { emails: [] })
  assert.equal(await use(11), null, 'native owner no longer admitted')
  await r.post('/__allowlist', {})
  assert.equal(await use(11), 11)
  assert.equal((await r.settings({ owner_id: undefined })).status, 200)
  assert.equal(await use(11), null, 'a retained mapping alone is insufficient')
  assert.equal((await r.settings()).status, 200)
  assert.equal(await use(11), 11)
  const current = { seq: c.seq, revision: c.revision }
  await r.setNow(c.now + 1000)
  await send(undefined, current)
  assert.equal(await use(11), null)
  await send(claim(11), { ...current, status: 409 })
  await r.setNow(c.now + 1000)
  await send(claim(11), current)
  assert.equal(await use(11), null, 'omission retains the floor without enrollment')

  // Race conflicting assignments of one generation at the same sequence.
  const competitors = [first, second]
  const race = await Promise.all(competitors.map(async signer => {
    const { policy } = await policyEnvelope(c, autonomousPolicy(), { ...current, preview_authority: claim(12, signer) })
    return r.post(path, { policy })
  }))
  assert.deepEqual(race.map(response => response.status).sort(), [200, 409])
  for (const [i, reply] of race.entries()) {
    assert.equal(reply.headers.has('RER-Policy-Signature'), reply.ok)
    assert.equal((await reply.json()).adopted?.preview_generation, reply.ok ? 12 : undefined)
    assert.equal(await use(12, competitors[i]), reply.ok ? 12 : null)
  }
  const winner = competitors[race.findIndex(response => response.ok)]
  await db.prepare('INSERT INTO ik_door_revoked_keys VALUES(?,?)').bind(installationId, kid).run()
  assert.equal(await use(12, winner), null)
  await send(claim(13))
  assert.equal(await use(13), null)

  await db.prepare('DELETE FROM ik_door_revoked_keys').run()
  await send(claim(14), { target: origin.replace('https:', 'http:') + path })
  assert.equal(await use(14), null)
  await send(claim(15), { target: 'https://relay.invalid' + path })
  assert.equal(await use(15), null)
  await send(claim(16), { ack: 16 })
  assert.equal(await use(16), 16)

  // Advancing either clock makes the competing proposal stale on the other.
  const updates = [
    { seq: c.seq + 1, revision: c.revision + 1, preview_authority: claim(16) },
    { seq: c.seq, revision: c.revision, preview_authority: claim(17, null) },
  ]
  const replies = await Promise.all(updates.map(async update => {
    const { policy } = await policyEnvelope(c, autonomousPolicy(), update)
    return r.post(path, { policy })
  }))
  assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 409])
  const index = replies.findIndex(reply => reply.ok)
  const { seq, revision, preview_authority } = updates[index]
  assert.deepEqual((await replies[index].json()).adopted, { seq, revision, preview_generation: preview_authority.generation })
  const stored = JSON.parse(await db.prepare('SELECT envelope FROM agent_door_state').first('envelope'))
  assert.deepEqual([stored.seq, stored.revision, stored._preview.generation], [seq, revision, preview_authority.generation])
  assert.equal((await replies[1 - index].json()).code, 'policy_stale')
  assert.equal(await use(16), index === 0 ? 16 : null)
  await r.setNow(c.now + 1000)
  await send(claim(18, second), { seq, revision, ack: 18 })
  assert.equal(await use(18, second), 18)
  assert.equal((await r.settings({ detached: true })).status, 200)
  assert.equal(await use(18, second), null, 'old policy remains in D1 after Stop')
  await send(claim(19))
  assert.equal(await use(19), null)
}
