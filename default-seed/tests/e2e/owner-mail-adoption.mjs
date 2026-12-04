import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { signJws } from '../../../modules/agent-door/conformance/crypto.mjs'
import { mailProofSignature, MAIL_PROOF_PATH, MAIL_PROOF_PROTOCOL } from '../../../modules/operator-auth/mail-proof.mjs'
import { emittedRuntime, owner, setupToken } from '../operator-auth/emitted-runtime.mjs'

// Two fresh installations, each driven through its shipped public claim door.
export async function ownerMailAdoption() {
 for (const business of [true, false]) {
  const secret = randomBytes(32).toString('hex'), versionId = randomUUID(), fingerprint = randomUUID()
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const installationId = randomUUID(), issuer = 'https://business.example.test'
  const relay = 'https://relay.example.test/api/managed-mail/send', submissions = []
  const app = await emittedRuntime({ oidc: !business, hostname: 'adoption.example.test', bindings: {
   SESSION_SECRET: secret, RER_VERSION: { id: versionId }, RER_DEPLOY_FINGERPRINT: fingerprint,
   MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: relay, MAIL_API_KEY: 'isolated-recorder',
   ...(business ? { RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ test: await crypto.subtle.exportKey('jwk', pair.publicKey) }) } : {}),
  }, async outboundMail(request) {
   assert.equal(request.url, relay)
   const message = await request.json()
   assert.equal(message.to, owner)
   submissions.push(message)
   return Response.json({ messageId: '<isolated-proof@relay.invalid>' }, { status: 202 })
  } })
  const post = (path, input) => app.call(path, { method: 'POST', input })
  const grants = () => app.db.prepare('SELECT count(*) AS n FROM oc_idp_grants').first('n')
  const signedRequest = async () => {
   const input = { nonce: randomBytes(32).toString('base64url'), expiresAt: Date.now() + 45000 }
   input.signature = await mailProofSignature(secret, { ...input, origin: app.origin, fingerprint, versionId })
   return () => app.call(MAIL_PROOF_PATH, { method: 'POST', input, headers: { 'rer-mail-proof': MAIL_PROOF_PROTOCOL } })
  }
  const proofStatus = async () => {
   const send = await signedRequest()
   return (await (await send()).json()).status
  }
  try {
   assert.equal(await grants(), 0)
   assert.equal(await proofStatus(), 'unverified')
   if (business) {
    const now = Math.floor(Date.now() / 1000)
    const payload = { v: 1, iss: issuer, aud: app.origin, installationId, email: owner, jti: randomUUID(), iat: now, exp: now + 120 }
    const sign = values => signJws(pair.privateKey, 'test', 'rer-owner-claim+jwt', values)
    assert.equal((await post('/auth/owner-claim', { token: await sign({ ...payload, installationId: randomUUID() }) })).status, 403)
    const token = await sign(payload)
    const admission = await post('/auth/owner-claim', { token })
    assert.equal(admission.status, 303)
    const cookie = admission.headers.get('set-cookie').split(';')[0]
    assert.equal((await (await app.call('/auth/session', { cookie })).json()).operator.role, 'owner')
    assert.equal((await post('/auth/owner-claim', { token })).status, 409)
    assert.equal(await proofStatus(), 'unverified')
    assert.equal(submissions.length, 0)
    assert.equal((await post('/auth/magic-link', { email: owner })).status, 202)
    const link = new URL(submissions[0].text.match(/https?:\/\/\S+/)[0])
    assert.equal(link.origin + link.pathname, app.origin + '/auth/confirm')
    const input = { token: link.searchParams.get('token') }
    assert.equal((await post(link.pathname, input)).status, 303)
    assert.equal((await post(link.pathname, input)).status, 400)
    assert.equal(await grants(), 0)
   } else {
    app.provider.allowOwnerClaim()
    const approved = await post('/auth/dependencies/setup', { token: setupToken, issuer: app.provider.issuer })
    assert.equal(approved.status, 200)
    const linked = await app.provider.link(app.call)
    assert.equal(linked.status, 200)
    assert.equal(await grants(), 1)
    const page = await app.call('/signin')
    assert.equal(page.status, 200)
    assert.ok((await page.text()).includes('/auth/oidc/auth'))
   }
   const send = await signedRequest()
   const answer = await (await send()).json()
   assert.deepEqual([answer.status, answer.mode, answer.providerMessageId], ['accepted', 'rer', '<isolated-proof@relay.invalid>'])
   assert.equal((await send()).status, 403)
   assert.equal(submissions.filter(mail => mail.subject === 'Run Edit Run mail check').length, 1)
  } finally { await app.close() }
 }
}
