import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { emittedRuntime, owner } from './emitted-runtime.mjs'

// The local issuer opens the real claim page. Only its response to the popup's
// exact source and origin carries a one-time grant; it never appears in a URL.
export async function signedClaimBrowser(browser, review) {
  let origin, grant
  const issuer = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.setHeader('cache-control', 'no-store')
    response.end(`<button>Open installation</button><script>
      const origin = ${JSON.stringify(origin)};
      let popup;
      document.querySelector('button').onclick = () => { popup = window.open(origin + '/auth/owner-claim') };
      addEventListener('message', e => {
        if (e.origin === origin && e.source === popup && e.data?.type === 'rer-owner-claim-ready') {
          popup.postMessage({ type: 'rer-owner-claim', displayName: 'Company Owner', token: ${JSON.stringify(grant)} }, origin);
        }
      });
    </script>`)
  })
  issuer.listen(0, '127.0.0.1')
  await once(issuer, 'listening')
  const issuerOrigin = 'http://127.0.0.1:' + issuer.address().port
  let worker, context
  try {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    worker = await emittedRuntime({ noMail: true, bindings: {
      RER_OWNER_CLAIM_ISSUER: issuerOrigin, RER_OWNER_CLAIM_INSTALLATION_ID: 'local-proof',
      RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ issuer: await crypto.subtle.exportKey('jwk', pair.publicKey) }),
      RER_REVIEW_FIRST_RUN: review ? '1' : '0',
    } })
    origin = worker.origin
    const now = Math.floor(Date.now() / 1000)
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
    const signed = encode({ alg: 'ES256', typ: 'rer-owner-claim+jwt', kid: 'issuer' }) + '.' + encode({
      v: 1, iss: issuerOrigin, aud: origin, installationId: 'local-proof', email: owner,
      jti: crypto.randomUUID(), iat: now, exp: now + 60,
    })
    grant = signed + '.' + Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, Buffer.from(signed))).toString('base64url')
    context = await browser.newContext()
    context.setDefaultTimeout(30_000)
    const page = await context.newPage()
    await page.goto(issuerOrigin)
    const posted = context.waitForEvent('response', { predicate: response => response.url() === origin + '/auth/owner-claim' && response.request().method() === 'POST' })
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button').click()])
    if (review) {
      await popup.getByRole('status').filter({ hasText: 'Ready to claim' }).waitFor()
      assert.equal((await worker.db.prepare('SELECT count(*) AS n FROM oa_operators').first()).n, 0)
      await popup.getByRole('button', { name: 'Claim your workspace' }).click()
    }
    assert.equal((await posted).status(), 303)
    assert.equal((await worker.db.prepare('SELECT display_name FROM oa_operators WHERE email=?').bind(owner).first()).display_name, 'Company Owner')
    assert.equal((await worker.db.prepare('SELECT count(*) AS n FROM oa_first_run').first()).n, review ? 0 : 1)
  } finally {
    await context?.close()
    await worker?.close()
    issuer.close()
  }
}
