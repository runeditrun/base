import { loopbackFetch as fetch } from '../../scripts/base-onboarding/loopback-fetch.mjs'
import assert from 'node:assert/strict'
import { verifiedLocalOwnerGrant } from '../operator-auth/local-owner-grant.mjs'

/** Run Edit Run's app.verify_owner read of a claimed installation: the exact answer platform claim.ts parses, and
 * each refused grant answered without owner data, all without a session or Origin. */
export async function ownerClaimStatus(signer, baseUrl, email) {
  await verifiedLocalOwnerGrant()
  const read = await signer.status(baseUrl, email)
  assert.equal(read.status, 200, JSON.stringify(read.body))
  assert.equal(read.door, 'base', 'Base answers the read: withDemo mounts the door, the seed routes nothing')
  assert.deepEqual(Object.keys(read.body).sort(), ['appOrigin', 'challenge', 'deployment', 'email', 'importDoor', 'installationId', 'owner', 'v'])
  assert.equal(read.body.challenge, read.jti)
  assert.equal(read.body.email, email)
  assert.equal(read.body.appOrigin, baseUrl)
  assert.match(read.body.owner.id, /\S/)
  assert.deepEqual({ ...read.body.owner, id: 'owner' }, { id: 'owner', role: 'owner', status: 'active' })
  assert.equal(typeof read.body.importDoor.enabled, 'boolean')
  assert.deepEqual(Object.keys(read.body.deployment).sort(), ['fingerprint', 'sourceSha', 'versionId'])
  assert.equal((await signer.status(baseUrl, email)).body.owner.id, read.body.owner.id, 'the native owner is stable across reads')
  const stranger = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const now = Math.floor(Date.now() / 1000)
  for (const [label, refused, status] of [
    ['unsigned', await signer.status(baseUrl, email, {}, { authorization: '' }), 401],
    ['another key', await signer.status(baseUrl, email, {}, { key: stranger.privateKey }), 403],
    ['expired', await signer.status(baseUrl, email, { iat: now - 400, exp: now - 100 }), 403],
    ['another issuer', await signer.status(baseUrl, email, { iss: 'https://another-issuer.example.test' }), 403],
    ['another installation', await signer.status(baseUrl, email, { installationId: 'another-installation' }), 403],
    ['another origin', await signer.status(baseUrl, email, { aud: 'https://another.example.test' }), 403],
    ['another owner', await signer.status(baseUrl, 'someone@example.test'), 403],
    ['a door action', await signer.status(baseUrl, email, { action: 'status' }), 403],
  ]) {
    assert.equal(refused.status, status, label)
    assert.deepEqual(Object.keys(refused.body), ['error'], label)
  }
  const get = await fetch(baseUrl + '/api/rer/owner-claim-status')
  assert.equal(get.status, 405)
}
