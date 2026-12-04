import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mailProofSignature, MAIL_PROOF_PATH, MAIL_PROOF_PROTOCOL } from '../../../modules/operator-auth/mail-proof.mjs'
import { emittedRuntime, owner } from '../operator-auth/emitted-runtime.mjs'

// Exercise the shipped proof route and transport. Only the provider's HTTP
// endpoint is replaced, so refused proofs must produce no outbound request.
export async function ownerMailFixture(mode, options) {
 const secret = randomBytes(32).toString('hex'), versionId = randomUUID(), fingerprint = randomUUID()
 const account = '1'.repeat(32), relay = 'https://relay.example.test/api/managed-mail/send'
 const destination = mode === 'rer' ? relay : `https://api.cloudflare.com/client/v4/accounts/${account}/email/sending/send`
 const receipt = '<isolated-proof@mail.invalid>', submissions = []
 const app = await emittedRuntime({ ...options, hostname: 'adoption.example.test', bindings: {
  ...options.bindings, SESSION_SECRET: secret, RER_VERSION: { id: versionId }, RER_DEPLOY_FINGERPRINT: fingerprint,
  MAIL_PROVIDER: mode, MAIL_API_KEY: 'isolated-recorder', MAIL_ACCOUNT_ID: account, MAIL_RELAY_URL: relay,
 }, async outboundMail(request) {
  assert.equal(request.url, destination)
  const mail = await request.json()
  assert.deepEqual(mail.to, mode === 'rer' ? owner : [owner])
  submissions.push(mail)
  if (mode === 'rer') return Response.json({ messageId: receipt }, { status: 202 })
  return Response.json({ success: true, errors: [], result: { message_id: receipt, delivered: [owner], queued: [], permanent_bounces: [] } })
 } })
 const post = (path, input) => app.call(path, { method: 'POST', input })
 async function checkProof(expected) {
  const before = submissions.length
  const input = { nonce: randomBytes(32).toString('base64url'), expiresAt: Date.now() + 45000 }
  input.signature = await mailProofSignature(secret, { ...input, origin: app.origin, fingerprint, versionId })
  const send = () => app.call(MAIL_PROOF_PATH, { method: 'POST', input, headers: { 'rer-mail-proof': MAIL_PROOF_PROTOCOL } })
  const answer = await (await send()).json()
  assert.equal(answer.status, expected, mode)
  if (expected === 'accepted') {
   assert.deepEqual([answer.mode, answer.providerMessageId], [mode, receipt])
   assert.equal((await send()).status, 403)
   assert.equal(submissions.at(-1).subject, 'Run Edit Run mail check')
  }
  assert.equal(submissions.length, before + Number(expected === 'accepted'))
 }
 async function confirmOwner() {
  const before = submissions.length
  assert.equal((await post('/auth/magic-link', { email: owner })).status, 202)
  assert.equal(submissions.length, before + 1)
  const link = new URL(submissions.at(-1).text.match(/https?:\/\/\S+/)[0])
  assert.equal(link.origin + link.pathname, app.origin + '/auth/confirm')
  const input = { token: link.searchParams.get('token') }
  assert.equal((await post(link.pathname, input)).status, 303)
  assert.equal((await post(link.pathname, input)).status, 400)
 }
 return { app, post, checkProof, confirmOwner, submissions }
}
