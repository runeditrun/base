import assert from 'node:assert/strict'
import { emittedRuntime, owner, setupToken } from '../operator-auth/emitted-runtime.mjs'

export async function ownerRelaySignIn() {
  const relayUrl = 'https://relay.example.test/api/managed-mail/send'
  const key = 'test-only-owner-relay'
  const member = 'teammate@example.test'
  const submissions = []
  let reply = () => Response.json({ messageId: '<test-receipt@example.test>' }, { status: 202 })
  const runtime = await emittedRuntime({
    files: true, bindings: { MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: relayUrl, MAIL_API_KEY: key },
    async outboundMail(request) {
      assert.equal(request.url, relayUrl)
      assert.equal(request.method, 'POST')
      assert.ok(request.headers.get('authorization') === `Bearer ${key}`)
      submissions.push(await request.json())
      return reply()
    },
  })
  const post = (path, input) => runtime.call(path, { method: 'POST', input })
  const signIn = email => post('/auth/magic-link', { email, returnTo: '/app' })
  try {
    const bootstrap = await post('/auth/bootstrap', { token: setupToken, displayName: 'Morgan Ortiz' })
    assert.equal(bootstrap.status, 303)
    const cookie = bootstrap.headers.get('set-cookie').split(';')[0]
    await bootstrap.body?.cancel()
    // An active teammate would get a link through a direct provider; the relay answers
    // them like an unknown address, so the public response does not reveal teammates.
    await runtime.db.prepare(`INSERT INTO oa_operators (id,email,display_name,role,status,created_at)
      VALUES (?,?,?,'member','active',?)`).bind(crypto.randomUUID(), member, 'Jamie Price', Date.now()).run()
    const refused = await signIn(member)
    assert.equal(refused.status, 202)
    assert.deepEqual(runtime.networkRequests, [])

    assert.equal((await signIn(owner.toUpperCase())).status, 202)
    assert.equal(submissions.length, 1)
    const [mail] = submissions
    assert.equal(mail.to, owner)
    assert.ok(mail.subject && mail.text && mail.html)
    const link = new URL(mail.text.match(/https?:\/\/\S+/)[0])
    assert.equal(link.origin, runtime.origin)
    assert.equal(link.pathname, '/auth/confirm')
    const confirmed = await post(link.pathname, { token: link.searchParams.get('token') })
    assert.equal(confirmed.status, 303)
    const fresh = confirmed.headers.get('set-cookie').split(';')[0]
    // The whole backup, and a key that outlives the session, go to an owner who has just shown who they are.
    for (const [path, input, made] of [['/api/portability/exports', {}, 201], ['/agents/api/keys', { name: 'My agent', access: 'look', days: 7 }, 201]]) {
      const open = await runtime.call(path, { method: 'POST', cookie, input })
      assert.deepEqual([open.status, JSON.stringify(await open.json()).includes('step_up_required')], [403, true], path)
      assert.equal((await runtime.call(path, { method: 'POST', cookie: fresh, input })).status, made, path)
    }
    assert.match(await (await runtime.call('/agents/keys', { cookie })).text(), /data-own-key-confirm/)

    // The relay cannot mail a teammate's invitation: the owner is handed its one-time link instead, and nothing is sent.
    const invited = await runtime.call('/auth/invite', { method: 'POST', cookie, input: { email: 'new@example.test', displayName: 'New Person', role: 'admin' } })
    assert.equal(invited.status, 202)
    const handed = await invited.json()
    assert.equal(handed.delivery, 'failed')
    assert.ok(handed.expiresAt > Date.now())
    assert.equal(submissions.length, 1)
    const inviteLink = new URL(handed.inviteUrl)
    assert.equal(inviteLink.origin + inviteLink.pathname, `${runtime.origin}/auth/confirm`)
    const joined = await post(inviteLink.pathname, { token: inviteLink.searchParams.get('token') })
    assert.equal(joined.status, 303)
    const teammate = joined.headers.get('set-cookie').split(';')[0]
    const teammateSession = await (await runtime.call('/auth/session', { cookie: teammate })).json()
    assert.equal(teammateSession.operator.email, 'new@example.test')
    assert.equal(teammateSession.operator.role, 'admin')
    assert.equal((await post(inviteLink.pathname, { token: inviteLink.searchParams.get('token') })).status, 400)
    // Anyone but the owner is refused with a code, so no link reaches them.
    const adminInvite = await runtime.call('/auth/invite', { method: 'POST', cookie: teammate, input: { email: 'other@example.test', displayName: 'Other Person', role: 'member' } })
    assert.equal(adminInvite.status, 403)
    assert.equal((await adminInvite.json()).error, 'teammate_mail_off')
    assert.equal(submissions.length, 1)
    const ownerStepUp = await runtime.call('/auth/step-up', { method: 'POST', cookie, input: { action: 'export' } })
    assert.equal(ownerStepUp.status, 202)
    assert.equal(submissions.length, 2)
    await runtime.db.prepare('UPDATE oa_operators SET email=? WHERE role=?').bind('renamed@example.test', 'owner').run()
    const teammateStepUp = await runtime.call('/auth/step-up', { method: 'POST', cookie, input: { action: 'export' } })
    assert.equal(teammateStepUp.status, 403)
    assert.equal((await teammateStepUp.json()).error, 'teammate_mail_off')
    // A page's own form gets a page back that says so.
    const formStepUp = await runtime.call('/auth/step-up', { method: 'POST', cookie, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'action=credentials%3Amint' })
    assert.deepEqual([formStepUp.status, formStepUp.headers.get('location')], [303, '/signin?notice=teammate_mail_off'])
    assert.match(await (await runtime.call('/signin?notice=teammate_mail_off', { cookie })).text(), /role="alert">This app can send mail only to the owner of its Business/)
    assert.equal(submissions.length, 2)
    await runtime.db.prepare('UPDATE oa_operators SET email=? WHERE role=?').bind(owner, 'owner').run()

    for (const response of [
      () => Response.redirect('https://elsewhere.example.test/collect', 307),
      () => Response.json({ error: key }, { status: 403 }),
    ]) {
      reply = response
      const failed = await signIn(owner)
      // The answer is the one every address gets; the failure is in the Worker log and the link is revoked.
      assert.equal(failed.status, 202)
      assert.ok((await runtime.db.prepare('SELECT revoked_at FROM oa_tokens ORDER BY created_at DESC,rowid DESC LIMIT 1').first()).revoked_at)
      assert.ok(!(await failed.text()).includes(key))
    }
    assert.equal(submissions.length, 4)
    // Mail fails from here on. An owner with a key made after a confirmation finds it beside the mailed link: signed out
    // on the sign-in page, and signed in where a new agent key needs a fresh confirmation. It brings them back there.
    const page = async (path, as) => await (await runtime.call(path, as ? { cookie: as } : {})).text()
    assert.match(await page('/signin'), /<p class="secondary-link"><a href="\/auth\/owner-key\/signin">/)
    assert.doesNotMatch(await page('/agents/keys', cookie), /data-own-key-confirm-beside/)
    const ownerKey = async as => (await (await runtime.call('/auth/owner-key', { method: 'POST', cookie: as, input: {} })).json()).key
    assert.ok(await ownerKey(cookie))
    assert.doesNotMatch(await page('/agents/keys', cookie), /data-own-key-confirm-beside/, 'a key made without a confirmation gives none')
    const keyed = await ownerKey(fresh)
    assert.match(await page('/signin?returnTo=/agents/keys'), /without email<\/p><div class="stack"><a class="action secondary" href="\/auth\/owner-key\/signin\?returnTo=%2Fagents%2Fkeys">/)
    const beside = /data-own-key-confirm-beside href="([^"]+)"/.exec(await page('/agents/keys', cookie))?.[1]
    assert.equal(beside, '/auth/owner-key/signin?returnTo=%2Fagents%2Fkeys')
    assert.match(await page(beside, cookie), /name="returnTo" value="\/agents\/keys"/)
    const again = await post('/auth/owner-key/signin', { key: keyed, returnTo: '/agents/keys' })
    assert.deepEqual([again.status, again.headers.get('location')], [303, '/agents/keys'])
    assert.match(await page('/agents/keys', again.headers.get('set-cookie').split(';')[0]), /data-own-key-form/)
    assert.equal((await post('/auth/owner-key/signin', { key: keyed, returnTo: '//elsewhere.example.test' })).headers.get('location'), '/app')
    assert.deepEqual(new Set(runtime.networkRequests.map(({ origin, path }) => origin + path)), new Set([relayUrl]))
    const off = await emittedRuntime({oidc:true, files:true, bindings:{MAIL_PROVIDER:'none'}})
    try {
      const alone = await off.call('/auth/bootstrap', {method:'POST', input:{token:setupToken, displayName:'Morgan Ortiz'}})
      assert.equal(alone.status, 303)
      assert.equal((await off.call('/api/portability/exports', {method:'POST', cookie:alone.headers.get('set-cookie').split(';')[0], input:{}})).status, 201, 'an owner no mail reaches is asked for no proof')
      for (const email of [owner, member]) {
        const response = await off.call('/auth/owner-magic-link', {method:'POST', input:{email}})
        assert.equal(response.status, 503)
      }
      assert.equal((await off.db.prepare('SELECT count(*) AS n FROM oa_tokens').first()).n, 0)
      const issuer = off.provider.issuer
      await off.db.prepare("INSERT INTO rer_dependency_link(interface,issuer,client_id,metadata,needs_relink,linked_at) VALUES('oidc-provider@1',?,'consumer','{}',0,1)").bind(issuer).run()
      const statusIs = async enabled => {
        const status = await off.call('/auth/dependencies/status')
        assert.equal(status.status, 200)
        assert.deepEqual((await status.json()).links, [{interface:'oidc-provider@1', issuer, linked:true, signInEnabled:enabled}])
      }
      const start = () => off.call('/auth/oidc/auth/start', {method:'POST', input:{}})
      await off.db.prepare('UPDATE oa_auth_settings SET idp_sign_in=1').run()
      await statusIs(false)
      const unlinked = await start()
      assert.equal(unlinked.status, 403)
      assert.equal((await unlinked.json()).error, 'provider_unlinked')
      assert.equal((await off.db.prepare('SELECT count(*) AS n FROM rer_dependency_keys').first()).n, 0)
      assert.equal((await off.call('/.well-known/rer-link/jwks/oidc-provider@1')).status, 200)
      await off.db.prepare('UPDATE oa_auth_settings SET idp_sign_in=0').run()
      await statusIs(false)
      await off.db.prepare('UPDATE oa_auth_settings SET idp_sign_in=1').run()
      await statusIs(true)
      assert.deepEqual(off.networkRequests, [])
      const started = await start()
      assert.equal(started.status, 303)
      assert.equal(new URL(started.headers.get('location')).origin, issuer)
      assert.deepEqual(off.mails, [])
    } finally { await off.close() }
    return true
  } finally {
    await runtime.close()
  }
}
