import assert from 'node:assert/strict'
import { reserveProof } from '../../../modules/operator-auth/mail-proof-reservation.mjs'
import { AuthStore } from '../../../modules/operator-auth/accounts/store.mjs'
import { emittedRuntime, owner, setupToken } from './emitted-runtime.mjs'

// A normal installation grant records local authority in the same admission
// as the spent JTI. Inspect the committed state without submitting any mail.
export async function verifiedLocalOwnerGrant() {
 const app = await emittedRuntime({ oidc: true, hostname: 'grant.example.test', bindings: { MAIL_PROVIDER: 'none' } })
 try {
  app.provider.allowOwnerClaim()
  const approved = await app.call('/auth/dependencies/setup', { method:'POST', input:{token:setupToken,issuer:app.provider.issuer} })
  assert.equal(approved.status,200)
  assert.equal((await app.provider.link(app.call)).status,200)
  const store = new AuthStore(app.db)
  for (const mode of ['cloudflare','rer']) {
   const key = 'mail-proof:' + crypto.randomUUID()
   assert.equal((await reserveProof(store,mode,key,0,owner))?.key,key)
   assert.equal(await reserveProof(store,mode,key,0,owner),null)
  }
  assert.equal(app.mails.length,0)
  assert.ok(app.networkRequests.every(request => request.origin === app.provider.issuer))
 } finally { await app.close() }
}
