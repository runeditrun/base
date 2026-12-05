import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, webcrypto } from 'node:crypto'
import { runtime } from './runtime.mjs'
import { autonomousPolicy, renewalEnvelope, seconds, signJws } from '../conformance/crypto.mjs'
import { decide } from '../policy/decide.ts'
import { document_sha256 } from '../policy/document.ts'

const sponsorBindingPath = '/api/rer/agent-sponsor-binding'

test('Business admission requires current settings or an attested owner sponsor under current policy', async t => {
 const local = await runtime({ paired: false })
 t.after(() => local.close())
 const token = { token: local.localToken }
 const read = () => local.tool('records.list', {}, token)
 const first = (await read()).result
 assert.equal(first.isError, false, first._meta?.['com.runeditrun/error']?.code)
 assert.equal((await read()).result.isError, false, 'no repeat approval')
 const write = (value: string) => local.tool('records.write', { id: 'standing-operation', value, idempotency_key: value }, token)
 for (const value of ['created', 'updated']) assert.equal((await write(value)).result.isError, false)
 assert.deepEqual(await local.db.prepare('SELECT value,version FROM test_records WHERE id=?').bind('standing-operation').first(), { value: 'updated', version: 2 })
 const policy = (await local.person('/agents/api/policy')).body.document
 for (const cls of ['money', 'gated'] as const) {
   const decision = decide({ document: policy, revision: 0, usageToday: () => 0, call: {
     seed: 'test', agent: 'local', specialist: null, classes: [{ class: cls, facts: { measure: 1 } }],
   } })
   assert.equal(decision.result, 'approval')
   assert.deepEqual(decision.approvers, ['role:owner'])
 }
 const blocked = { ...policy, rules: [{ id: 'company-block', class: '*', do: 'blocked' }], spend: { none: true } }
 const updated = await local.fetch('/agents/api/policy', { method: 'PUT', headers: { cookie: local.c.person.cookie, origin: local.c.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document: blocked }) })
 assert.equal(updated.status, 200)
 assert.equal((await read()).result.isError, true, 'the company policy overrides the local default')
 assert.equal((await write('blocked')).result.isError, true)
 assert.equal((await local.db.prepare('SELECT version FROM test_records WHERE id=?').bind('standing-operation').first()).version, 2)

 const r = await runtime()
 t.after(() => r.close())
 const listed = () => r.mcp('tools/list')
 const pull = async () => {
  const iat = Math.floor(Date.now() / 1000), { issuer, installationId } = r.c.signer
  const signed = await r.sign('rer-agent-decisions+jwt', { v: 1, iss: issuer, aud: r.c.origin, sub: installationId, business: r.c.business, after: 0, limit: 200, iat, exp: iat + 60, jti: randomUUID() })
  const response = await r.post('/api/rer/agent-decisions', { pull: signed })
  await response.body?.cancel()
  return response.status
 }
 // Paired settings, signed token, but no envelope yet: nothing to compare the token's business claim with.
 const unbound = await listed()
 assert.equal(unbound.status, 401)
 assert.match(unbound.headers.get('www-authenticate') ?? '', /resource_metadata=/)
 assert.equal((await r.adopt(null)).status, 200)
 const bound = await listed()
 assert.equal(bound.status, 200)
 assert.deepEqual(bound.result.tools, [])
 assert.equal(await pull(), 200)
 // An install with no settings row was never paired: a missing row is a stopped Business, not a running one.
 // The token also loses its subject mapping (owner_id lives in that row); the signed relay pull proves the stop reader.
 await r.db.prepare('DELETE FROM bs_settings').run()
 const unpaired = await listed()
 assert.equal(unpaired.status, 401)
 assert.match(unpaired.headers.get('www-authenticate') ?? '', /resource_metadata=/)
 assert.equal(await pull(), 404)
 const unoffered = await r.post(sponsorBindingPath, {})
 assert.equal(unoffered.status, 404)
 await unoffered.body?.cancel()

 const fresh = await runtime({ ownerSponsor: true })
 t.after(() => fresh.close())
 await checkOwnerSponsor(fresh)
})

async function checkOwnerSponsor(r: Awaited<ReturnType<typeof runtime>>) {
 const { signer: { issuer, installationId, kid }, origin, business, person: { sub: ownerId, email } } = r.c
 const document = autonomousPolicy()
 const documentHash = await document_sha256(document)
 const adopt = async (confirmedBy: string) => {
  const revisionSignature = await r.sign('rer-agent-policy-revision+jwt', {
   v: 1, iss: issuer, catalogue: document.catalogue, business, revision: r.c.revision + 1,
   document_sha256: documentHash, confirmed_by: confirmedBy,
  })
  const adopted = await r.adopt(document, { revision_signature: revisionSignature })
  assert.equal(adopted.status, 200)
  return adopted.payload
 }
 const grant = async (jti = randomUUID()) => {
  const iat = seconds(r.c.now)
  return { Authorization: `Bearer ${await r.sign('rer-import-grant+jwt', {
   v: 1, iss: issuer, aud: origin, installationId, email, jti, iat, exp: iat + 60, action: 'owner-claim-status',
  })}` }
 }
 const jti = randomUUID(), authorization = await grant(jti)
 const status = async () => {
  const response = await r.post('/api/rer/owner-claim-status', {}, authorization)
  assert.equal(response.status, 200)
  return response.json()
 }
 const attested = await status()
 assert.equal(attested.challenge, jti)
 assert.deepEqual(await status(), attested, 'owner status replies remain repeatable')
 assert.equal(attested.importDoor.enabled, false)
 const claims = (overrides = {}) => {
  const iat = seconds(r.c.now)
  return { v: 1, iss: issuer, aud: origin, sub: installationId, business, seq: r.c.seq, revision: r.c.revision,
   owner_id: ownerId, native_owner_id: attested.owner.id, email, jti, iat, exp: iat + 60, ...overrides }
 }
 const bind = async (binding: string, proof = authorization) => {
  const response = await r.post(sponsorBindingPath, { binding }, proof)
  return { status: response.status, body: await response.json() }
 }
 const binding = (overrides = {}) => r.sign('rer-agent-sponsor-binding+jwt', claims(overrides))
 const read = () => r.tool('records.list', {})

 await adopt(randomUUID())
 assert.equal((await read()).status, 401)
 assert.deepEqual(await bind(await binding()), { status: 403, body: { code: 'policy_owner_mismatch' } })
 const adopted = await adopt(ownerId)
 const [valid, wrongNativeOwner, wrongIssuer, unrelatedGrant, otherKey] = await Promise.all([
  binding(), binding({ native_owner_id: randomUUID() }), binding({ iss: 'https://other-synthetic.invalid' }), grant(),
  webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']),
 ])
 const wrongSigner = await signJws(otherKey.privateKey, kid, 'rer-agent-sponsor-binding+jwt', claims())
 for (const token of [wrongIssuer, wrongSigner]) {
  assert.deepEqual(await bind(token), { status: 403, body: { code: 'binding_invalid' } })
 }
 for (const [token, proof] of [[wrongNativeOwner, authorization], [valid, unrelatedGrant]] as const) {
  assert.deepEqual(await bind(token, proof), { status: 403, body: { code: 'owner_mismatch' } })
 }
 const setCustody = (installation: string) => r.db.prepare('UPDATE oc_owner_claims SET installation_id=? WHERE operator_id=?').bind(installation, attested.owner.id).run()
 await setCustody('synthetic-other-installation')
 assert.deepEqual(await bind(valid), { status: 409, body: { code: 'binding_unavailable' } })
 await setCustody(installationId)
 const attempts = await Promise.all([bind(valid), bind(valid)])
 assert.deepEqual(attempts.map(attempt => attempt.status).sort(), [200, 409])
 assert.deepEqual(await bind(valid), { status: 409, body: { code: 'binding_unavailable' } })
 assert.equal((await read()).result.isError, false)
 assert.equal((await r.mcp('tools/list', {}, { token: await r.token({ sub: randomUUID() }) })).status, 401)
 assert.equal((await r.tool('events.list', {})).status, 403, 'overbroad credential scopes are clamped')
 assert.equal(await r.db.prepare('SELECT 1 FROM bs_settings WHERE singleton=1').first(), null)

 await r.setNow(r.c.now + 2000)
 const renewed = await renewalEnvelope(r.c, adopted)
 const renewal = await r.post('/api/rer/agent-policy', { policy: renewed.policy })
 assert.equal(renewal.status, 200)
 await renewal.body?.cancel()
 assert.equal((await read()).result.isError, false)

 assert.equal((await r.person('/agents/api/pause', { paused: true })).status, 200)
 assert.equal((await read()).status, 401)
 assert.equal((await r.person('/agents/api/pause', { paused: false })).status, 200)
 assert.equal((await read()).status, 401, 'unpausing cannot revive a retired binding')
 assert.equal((await bind(valid)).status, 409)
 const freshJti = randomUUID()
 assert.equal((await bind(await binding({ jti: freshJti }), await grant(freshJti))).status, 200)
 assert.equal((await bind(valid)).status, 409, 'an earlier consumed grant cannot replace a fresh binding')

 const id = 'sponsor-guarded-record'
 const write = (value: string) => r.tool('records.write', { id, value, idempotency_key: value })
 assert.equal((await write('before-custody-change')).result.isError, false)
 const cutOff = await write('synthetic-base-change-custody')
 assert.equal(cutOff.result?._meta?.['com.runeditrun/error']?.code, 'sponsor_unavailable')
 assert.deepEqual(await r.db.prepare('SELECT value,version FROM test_records WHERE id=?').bind(id).first(), { value: 'before-custody-change', version: 1 })
 assert.equal((await read()).status, 401)
}
