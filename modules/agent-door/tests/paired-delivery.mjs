import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { importDoorSchema } from '../../import-kit/src/door/schema.ts'
import { specialistPairing } from '../../specialist-events/pairing.ts'
import { specialistKeyPath, specialistKeyResponse } from '../../specialist-events/challenge.ts'
import { queueSpecialistEvent, sendDueSpecialistEvent } from '../../specialist-events/outbox.ts'
import { keyedHash, seal } from '../../operator-auth/identity/oidc/crypto.mjs'
import { signJws } from '../conformance/crypto.mjs'

export async function provePairedDelivery(t, runtime) {
  const { db, c, secret } = runtime
  const { issuer, installationId, kid } = c.signer
  const appOrigin = c.origin
  const trust = { issuer, installationId, appOrigin, expectedEmail: c.person.email,
    publicKeys: { [kid]: await crypto.subtle.exportKey('jwk', c.ring.publicKey) } }
  const pairing = specialistPairing(db, trust, installationId, secret)
  await db.prepare(importDoorSchema.find(sql => sql.includes('CREATE TABLE IF NOT EXISTS ik_door_revoked_keys'))).run()
  // Upgrade an installation which already has the reviewed singleton signer.
  const previewKey = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign','verify'])
  const purpose = 'rer-specialist-event-key-v1'
  const sealed = await seal(await keyedHash(secret, purpose, 'at-rest'), purpose, await crypto.subtle.exportKey('jwk', previewKey.privateKey))
  await db.prepare('CREATE TABLE rer_specialist_event_key(singleton INTEGER PRIMARY KEY, sealed_key TEXT NOT NULL)').run()
  await db.prepare('INSERT INTO rer_specialist_event_key VALUES(1,?)').bind(sealed).run()
  const schema = await readFile(new URL('../../specialist-events/schema.sql', import.meta.url), 'utf8')
  for (const sql of schema.trim().split(';').filter(s => s.trim())) await db.prepare(sql).run()
  const event = { eventId: crypto.randomUUID(), resourceId: 'check-42', type: 'uptime.check.failed',
    occurredAt: new Date().toISOString(), payload: { name: 'Café' } }
  const aud = appOrigin + specialistKeyPath
  const iat = Math.floor(Date.now() / 1000)
  const claims = { iss: issuer, aud, sub: installationId, business: c.business, jti: crypto.randomUUID(), iat, exp: iat + 120 }
  let active = pairing
  const answer = async (fields = {}, signer = c.ring.privateKey) => {
    const token = await signJws(signer, kid, 'rer-specialist-event-key+jwt', { ...claims, ...fields })
    return specialistKeyResponse(new Request(aud, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: '{}' }), active)
  }
  const stranger = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign','verify'])
  assert.equal((await answer({}, stranger.privateKey)).status, 403)
  for (const fields of [{ aud: appOrigin }, { business: 'another' }, { sub: 'another' }, { iss: appOrigin }, { exp: iat + 121 }, { iat: iat - 120, exp: iat }])
    assert.equal((await answer(fields)).status, 403)
  const response = await answer()
  assert.equal(response.status, 200)
  const { challenge, key } = await response.json()
  assert.equal(challenge, claims.jti)
  assert.deepEqual(Object.keys(key).sort(), ['crv','kty','x','y'])
  assert.equal(key.x, (await crypto.subtle.exportKey('jwk', previewKey.publicKey)).x, 'the preview signer survives upgrade')
  const importVerifier = jwk => crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  let verifyKey = await importVerifier(key)
  const bodies = []
  const endpoint = issuer+'/api/business/'+c.business+'/specialist-events'
  let receivedHeaders
  async function receive(url, init) {
    assert.equal(url, endpoint)
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'manual')
    assert.match(init.headers['RER-Event-Signature'], /^[A-Za-z0-9_-]{86}$/)
    const signature = Buffer.from(init.headers['RER-Event-Signature'], 'base64url')
    const bytes = Buffer.from(`POST\n${endpoint}\n${init.body}`)
    if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifyKey, signature, bytes)) {
      return new Response(null, {status: 401})
    }
    bodies.push(init.body)
    receivedHeaders = init.headers
    if (bodies.length === 1) throw Error('Receipt lost at network edge')
    return Response.json({ eventId: event.eventId, status: 'accepted', duplicate: true })
  }
  const edge = t.mock.method(globalThis, 'fetch', receive)
  try {
    await queueSpecialistEvent(pairing, event).run()
    await sendDueSpecialistEvent(pairing)
    const pending = await db.prepare('SELECT attempts,last_error FROM rer_specialist_events').first()
    assert.deepEqual(pending, { attempts: 1, last_error: 'delivery_unavailable' })
    await db.prepare('UPDATE rer_specialist_events SET retry_at=0').run()
    active = specialistPairing(db, trust, installationId, crypto.randomUUID())
    assert.equal((await answer({ business: 'another' })).status, 403)
    assert.equal((await answer({}, stranger.privateKey)).status, 403)
    const [first, second] = await Promise.all([answer(), answer()])
    assert.equal(first.status, 200)
    const rotated = await first.json()
    assert.equal(rotated.challenge, claims.jti)
    assert.deepEqual(rotated.key, (await second.json()).key, 'one signer wins concurrent rotation')
    assert.notEqual(rotated.key.x, key.x)
    verifyKey = await importVerifier(rotated.key)
    await sendDueSpecialistEvent(active)
    const newGeneration = active
    active = pairing
    assert.deepEqual((await (await answer()).json()).key, key, 'old workers cannot replace the new signer')
    active = newGeneration
    assert.deepEqual((await (await answer()).json()).key, rotated.key)
    assert.deepEqual(bodies, [bodies[0], bodies[0]])
    assert.deepEqual(JSON.parse(bodies[0]), { ...event, installationId })
    const edited = bodies[0].replace('check-42', 'check-43')
    assert.equal((await receive(endpoint, {method: 'POST', body: edited, headers: receivedHeaders, redirect: 'manual'})).status, 401)
    assert.equal(await db.prepare('SELECT count(*) AS n FROM rer_specialist_events').first('n'), 0)
    await db.prepare('INSERT INTO ik_door_revoked_keys(installation_id,kid) VALUES(?,?)').bind(installationId, kid).run()
    assert.equal((await answer()).status, 403)
    await queueSpecialistEvent(pairing, event).run()
    await sendDueSpecialistEvent(pairing)
    assert.equal(bodies.length, 2)
    assert.equal(await db.prepare('SELECT count(*) AS n FROM rer_specialist_events').first('n'), 0)
  } finally { edge.mock.restore() }
}
