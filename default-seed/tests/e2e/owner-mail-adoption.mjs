import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { signJws } from '../../../modules/agent-door/conformance/crypto.mjs'
import { migrate, owner, setupToken } from '../operator-auth/emitted-runtime.mjs'
import { ownerMailFixture } from './owner-mail-fixture.mjs'

async function businessClaim() {
 const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
 const installationId = randomUUID(), issuer = 'https://business.example.test'
 const { app, post, checkProof, confirmOwner, submissions } = await ownerMailFixture('rer', { bindings: {
  RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
  RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ test: await crypto.subtle.exportKey('jwk', pair.publicKey) }),
 } })
 try {
  const now = Math.floor(Date.now() / 1000)
  const payload = { v: 1, iss: issuer, aud: app.origin, installationId, email: owner, jti: randomUUID(), iat: now, exp: now + 120 }
  const sign = values => signJws(pair.privateKey, 'test', 'rer-owner-claim+jwt', values)
  await checkProof('unverified')
  assert.equal((await post('/auth/owner-claim', { token: await sign({ ...payload, installationId: randomUUID() }) })).status, 403)
  const token = await sign(payload)
  const admission = await post('/auth/owner-claim', { token })
  assert.equal(admission.status, 303)
  const cookie = admission.headers.get('set-cookie').split(';')[0]
  assert.equal((await (await app.call('/auth/session', { cookie })).json()).operator.role, 'owner')
  assert.equal((await post('/auth/owner-claim', { token })).status, 409)
  await checkProof('unverified')
  assert.equal(submissions.length, 0)
  await confirmOwner()
  assert.equal(await app.db.prepare('SELECT count(*) AS n FROM oc_idp_grants').first('n'), 0)
  await checkProof('accepted')
 } finally { await app.close() }
}

async function idpClaim(mode, upgrade) {
 const { app, post, checkProof, confirmOwner } = await ownerMailFixture(mode, {
  oidc: true, ...(upgrade ? { migrateThrough: '0046_owner_mailboxes.sql' } : {}),
 })
 try {
  const grants = () => app.db.prepare('SELECT count(*) AS n FROM oc_idp_grants').first('n')
  assert.equal(await grants(), 0)
  await checkProof('unverified')
  app.provider.allowOwnerClaim()
  assert.equal((await post('/auth/dependencies/setup', { token: setupToken, issuer: app.provider.issuer })).status, 200)
  assert.equal((await app.provider.link(app.call)).status, 200)
  assert.equal(await grants(), 1)
  const page = await app.call('/signin')
  assert.equal(page.status, 200)
  assert.ok((await page.text()).includes('/auth/oidc/auth'))

  if (upgrade) {
   // Main's schema has the completed installation claim but no local marker.
   assert.equal(await app.db.prepare("SELECT name FROM sqlite_master WHERE name='oa_local_mail_authority'").first(), null)
   await migrate(app.db, '0047_local_mail_authority.sql')
   assert.equal(await app.db.prepare('SELECT count(*) AS n FROM oa_local_mail_authority').first('n'), 0)
   await checkProof('unverified')
   await confirmOwner()
  }
  await checkProof('accepted')
  if (upgrade) {
   // The restore regression separately drives the export/stage/finalize API.
   await app.db.batch(['oa_local_mail_authority', 'oa_owner_mailboxes'].map(name => app.db.prepare('DELETE FROM ' + name)))
   await checkProof('unverified')
   await confirmOwner()
   await checkProof('accepted')
   await app.db.prepare("UPDATE oa_operators SET version=version+1 WHERE role='owner'").run()
   await checkProof('unverified')
   await confirmOwner()
   await checkProof('accepted')
   assert.equal(await grants(), 1)
  }
 } finally { await app.close() }
}

export async function ownerMailAdoption() {
 await businessClaim()
 await idpClaim('rer', false)
 for (const mode of ['rer', 'cloudflare']) await idpClaim(mode, true)
}
