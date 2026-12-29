import assert from 'node:assert/strict'
import { heldPolicy } from '../conformance/crypto.mjs'
import { heldCallErasure } from '../index.ts'
import { runtime } from './runtime.mjs'

const policy = { ...heldPolicy(), rules: [heldPolicy().rules[0]] }
const ada = 'ada.private@example.com', file = `email,name\n${ada},Ada\nben@example.com,Ben\n`
const answer = result => result.isError ? JSON.parse(result.content[0].text) : result.structuredContent

/** A held file import runs from its record once, then the record proves the decision without the file.
 * Erasing a person closes the waiting calls that carry them. A file too large to go through is refused with its size. */
export async function proveHeldPayload() {
  const r = await runtime({ pages: true })
  try {
    const send = (id, content = file, options) => r.tool('leads.import', { id, file: content, idempotency_key: id }, options)
    const row = async id => {
      const { saved, ...rest } = await r.db.prepare('SELECT state,saved,approvals,result FROM agent_door_approvals WHERE id=?').bind(id).first()
      return { ...rest, saved: JSON.parse(saved) }
    }
    const hold = async (id, content, options) => (await send(id, content, options)).result._meta['com.runeditrun/approval'].id
    const decide = async (id, action = 'approve') => {
      const path = '/agents/api/approvals/' + id, { revision, summary, summary_sha256 } = (await r.person(path)).body.approval
      assert.ok(JSON.stringify(summary).includes('@'), 'the person sees what they decide')
      return (await r.person(`${path}/${action}`, { revision, summary_sha256 })).body
    }
    const closed = async (id, state) => {
      const { saved, ...now } = await row(id)
      assert.equal(now.state, state)
      assert.ok(!JSON.stringify(saved).includes(ada) && saved.args === undefined, state)
      assert.ok(saved.tool && saved.digest && saved.summary_sha256 && saved.principal.agent.id && saved.approvers.length)
      assert.equal(saved.summary.target.id, saved.key)
      assert.ok(!('items' in saved.summary) && saved.summary.withheld.includes('items') && saved.summary.withheld.includes('target.email'))
    }
    assert.equal((await r.adopt(policy)).status, 200)

    const ran = await hold('ran')
    assert.equal((await row(ran)).saved.args.file, file, 'a call that has not run keeps its file')
    assert.equal((await decide(ran)).approval.state, 'executed')
    await closed(ran, 'executed')
    assert.equal(JSON.parse((await row(ran)).approvals).length, 1)
    const page = await (await r.fetch('/agents/approvals/' + ran, { headers: { cookie: r.c.person.cookie } })).text()
    assert.ok(page.includes('data-approval-withheld') && !page.includes(ada))
    assert.ok(page.includes('data-approval-result="unknown"'))
    const first = (await send('ran')).result
    assert.equal(answer(first).lines, 3)
    assert.deepEqual((await send('ran')).result.structuredContent, first.structuredContent)
    assert.equal(answer((await send('ran', file + 'x')).result).code, 'idempotency_conflict')

    const rejected = await hold('rejected')
    await decide(rejected, 'reject')
    await closed(rejected, 'rejected')
    assert.equal(answer((await send('rejected')).result).code, 'approval_rejected')
    const failed = await hold('failed', file + 'refuse-me')
    await decide(failed)
    await closed(failed, 'refused')

    // One person is erased. Someone else's waiting call still runs.
    const waiting = await hold('waiting'), other = await hold('other', 'email,name\nzoe@example.com,Zoe\n')
    // What ran under review names people in its summary and in what its undo puts back.
    assert.equal((await r.adopt({ ...policy, reviewers: ['sponsor'], rules: [{ id: 'all', class: '*', do: 'review' }] })).status, 200)
    const opened = async result => (await result).result._meta['com.runeditrun/review'].id
    const listed = async id => (await r.person('/agents/api/reviews')).body.reviews.find(review => review.id === id)
    const seen = await opened(send('seen')), theirs = await opened(send('theirs', 'email,name\nzoe@example.com,Zoe\n'))
    const write = (value, key) => opened(r.tool('records.write', { id: 'contact', value, idempotency_key: key }))
    await write(ada, 'contact-1')
    const changed = await write('nobody', 'contact-2')
    assert.ok((await listed(changed)).undo.available)
    await r.db.batch(heldCallErasure(r.db, [ada], r.c.now))
    for (const id of [seen, changed]) {
      const { summary, undo, state } = await listed(id)
      assert.deepEqual([summary, undo.available, state], [{ withheld: ['erased'] }, false, 'open'])
      assert.equal((await r.person(`/agents/api/reviews/${id}/reviewed`, {})).body.review.state, 'reviewed')
    }
    assert.ok(JSON.stringify((await listed(theirs)).summary).includes('zoe@example.com'))
    assert.equal((await r.adopt(policy)).status, 200)
    for (const table of ['approvals', 'calls', 'audit', 'events', 'reviews']) {
      assert.ok(!JSON.stringify((await r.db.prepare(`SELECT * FROM agent_door_${table}`).all()).results).includes(ada), table)
    }
    assert.equal((await row(waiting)).state, 'refused')
    for (const id of ['waiting', 'ran']) assert.equal(answer((await send(id)).result).code, 'subject_erased')
    assert.equal((await decide(other)).approval.state, 'executed')

    // An agent looks for the erased person. A reviewer sees the search, and no table keeps the words again.
    assert.equal((await r.adopt(heldPolicy())).status, 200)
    const search = (await r.tool('pages.find', { q: ada })).result
    assert.deepEqual(search.structuredContent, { pages: [] })
    const { reviews } = (await r.person('/agents/api/reviews')).body
    const review = reviews.find(item => item.id === search._meta['com.runeditrun/review'].id)
    assert.equal(review.tool, 'synthetic.pages.find')
    assert.deepEqual(review.summary, { withheld: ['arguments'] })
    for (const table of ['reviews', 'approvals', 'calls', 'audit', 'events']) {
      assert.ok(!JSON.stringify((await r.db.prepare(`SELECT * FROM agent_door_${table}`).all()).results).includes(ada), table)
    }
    assert.equal((await r.adopt(policy)).status, 200)

    // A call that expires undecided lets go of its file too.
    const desk = async () => ({ token: await r.token({ act: { sub: 'desk', name: 'Imports' } }) })
    const late = await hold('late', file, await desk()), link = '/agents/approvals/' + late
    await r.setNow(r.c.now + 1000)
    const idle = await hold('idle', file, await desk())
    // Signed out, the link says what it is for and leads back to the request.
    const signedOut = await (await r.fetch(link)).text()
    assert.match(signedOut, /sent for approval/)
    assert.ok(signedOut.includes(`/signin?returnTo=${encodeURIComponent(link)}"`))
    await r.setNow(Date.parse((await row(late)).saved.expires_at))
    assert.equal((await r.adopt(policy)).status, 200)
    const poll = async () => answer((await send('late', file, await desk())).result)
    const lapsed = await poll()
    assert.equal(lapsed.code, 'approval_expired')
    assert.match(lapsed.message, /lapsed.*Nothing ran/)
    assert.ok(lapsed.url.endsWith(link) && lapsed.next.includes('new idempotency_key'))
    await closed(late, 'expired')
    assert.deepEqual(await poll(), lapsed)
    // Stop meets a polled expiry, a second deadline exactly, and one request still waiting.
    const live = await hold('live', file, await desk())
    await r.setNow(Date.parse((await row(idle)).saved.expires_at))
    const stop = () => r.person('/agents/api/agents/desk/revoke', {})
    assert.deepEqual((await stop()).body, { revoked: true, closed: 1 })
    assert.deepEqual((await stop()).body, { revoked: true })
    for (const id of [late, idle]) {
      await closed(id, 'expired')
      const { revision, summary_sha256, decision_id } = (await row(id)).saved
      const claim = await r.db.prepare("SELECT state,json_extract(outcome,'$.code') AS code FROM agent_door_calls WHERE decision_id=?").bind(decision_id).first()
      assert.deepEqual(claim, { state: 'refused', code: 'approval_expired' })
      const reply = await r.person('/agents/api/approvals/' + id + '/approve', { revision, summary_sha256 })
      assert.deepEqual([reply.status, reply.body.code], [409, 'approval_expired'])
    }
    await closed(live, 'refused')
    assert.equal(JSON.parse((await row(live)).result).code, 'agent_revoked')
    const anew = await hold('late-again')
    assert.equal((await row(anew)).state, 'pending', 'a new key asks anew')
    await decide(anew, 'reject')

    // An agent that fills its owner's queue is refused before it asks. What waits stays, is found again and makes room once it is answered.
    const mine = await hold('mine'), waits = () => r.db.prepare("SELECT count(*) n FROM agent_door_approvals WHERE state='pending'").first('n'), old = await waits()
    await r.db.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<199)
      INSERT INTO agent_door_approvals(id,state,saved) SELECT 'waits-'||n,state,json_set(saved,'$.expires_at','9999-01-01T00:00:00.000Z') FROM agent_door_approvals,seq WHERE id=?`).bind(mine).run()
    const full = (await send('one-more')).result, told = answer(full)
    assert.deepEqual([told.code, told.waiting, told.max_waiting, told.ends_first.id, told.business_request?.arguments.id], ['too_many_waiting', 200, 200, mine, mine])
    assert.ok(told.message.includes('Every request that waits still waits.') && told.next.includes(r.c.origin + '/agents'))
    assert.equal(await waits(), old + 199)
    assert.equal(await hold('mine'), mine)
    await decide(mine, 'reject')
    assert.ok(await hold('one-more'))
    assert.equal(answer((await send('and-another')).result).code, 'too_many_waiting')
    await r.db.prepare("DELETE FROM agent_door_approvals WHERE id LIKE 'waits-%'").run()

    // Too large to wait for a person: nothing is asked or run. Without a person it goes through.
    const large = 'email\n' + 'person@example.com\n'.repeat(150_000)
    const asked = () => r.db.prepare('SELECT count(*) n FROM agent_door_approvals').first('n'), before = await asked()
    const refused = answer((await send('large', large)).result)
    assert.equal(refused.code, 'held_call_too_large')
    assert.ok(refused.sent_bytes > refused.max_bytes && refused.message.includes(refused.sent_bytes) && refused.next)
    assert.equal(await asked(), before)
    assert.equal((await r.adopt()).status, 200)
    assert.equal(answer((await send('large', large)).result).lines, 150_001)

    // The credential is checked first. Only a known agent learns the size and the limit.
    const body = 'x'.repeat(20_000_000), size = String(body.length)
    const post = headers => r.fetch('/mcp', { method: 'POST', body, headers: { origin: r.c.origin, 'content-type': 'application/json', ...headers } })
    assert.equal((await post({ 'content-length': size })).status, 401)
    const response = await post({ 'content-length': size, authorization: `Bearer ${await r.token()}` })
    assert.equal(response.status, 413)
    const { data } = (await response.json()).error
    assert.equal(data.code, 'body_too_large')
    for (const value of [size, String(data.max_bytes)]) assert.ok(data.message.includes(value))
  } finally { await r.close() }
}
