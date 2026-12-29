import assert from 'node:assert/strict'
import { autonomousPolicy, heldPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

const NAME = 'approvals.withdraw'

/** An agent takes back its own waiting request and nothing else, and an erased request takes nobody's list of events away. */
export async function checkTakenBack() {
 const r = await runtime({ pages: true })
 try {
  const only = heldPolicy()
  assert.equal((await r.adopt({ ...only, rules: [only.rules[0]] })).status, 200)
  const agent = (sub: string, scope?: string) => r.token({ act: { sub, name: sub }, ...scope && { scope } }) as Promise<string>
  const [mine, other, reader] = await Promise.all([agent('mine'), agent('other'), agent('reader', 'records:read')])
  const said = (answer: any) => answer.error?.data ?? answer.result._meta?.['com.runeditrun/error'] ?? answer.result.structuredContent
  const ask = async (id: string, token = mine) => (await r.tool('records.write', { id, value: 'ok', idempotency_key: id }, { token }) as any).result
  const held = async (id: string, token = mine) => (await ask(id, token))._meta['com.runeditrun/approval'] as { id: string; url: string }
  const back = async (request: string, key: string, token = mine) => said(await r.tool(NAME, { request, idempotency_key: key }, { token }))
  const view = async (id: string) => (await r.person('/agents/api/approvals/' + id)).body.approval
  const approve = async (id: string) => {
   const { revision, summary_sha256 } = await view(id)
   return (await r.person(`/agents/api/approvals/${id}/approve`, { revision, summary_sha256 })).body
  }
  const listed = async (token: string) => (await r.mcp('tools/list', {}, { token }) as any).result.tools.some((tool: { name: string }) => tool.name === 'synthetic.' + NAME)
  assert.deepEqual([await listed(mine), await listed(reader)], [true, false])

  // Its own, by the id or the link: closed without a person, and neither the same call nor a late yes runs it.
  const first = await held('first'), linked = await held('linked')
  assert.deepEqual(await back(first.id, 'back-1'), { request: first.id, state: 'taken_back' })
  assert.deepEqual(await back(first.id, 'back-1'), { request: first.id, state: 'taken_back' })
  assert.equal((await back(linked.url, 'back-2')).state, 'taken_back')
  assert.equal(said({ result: await ask('first') }).code, 'taken_back')
  await approve(first.id)
  assert.deepEqual([(await view(first.id)).state, (await view(first.id)).code], ['refused', 'taken_back'])
  assert.equal(await r.db.prepare('SELECT count(*) AS n FROM test_records').first('n'), 0)
  const page = await (await r.fetch('/agents/approvals/' + first.id, { headers: { cookie: r.c.person.cookie } })).text()
  assert.ok(page.includes('data-approval-code="taken_back"'))
  assert.ok(!page.includes('data-approval-action'))

  // Another agent's request and one that never was read the same, and stay as they are.
  const theirs = await held('theirs', other)
  assert.deepEqual([(await back(theirs.id, 'back-3')).code, (await back(crypto.randomUUID(), 'back-4')).code], ['request_unknown', 'request_unknown'])
  assert.equal((await view(theirs.id)).state, 'pending')
  // One that a person has answered, or that runs, is not taken back.
  const done = await held('done')
  assert.equal((await approve(done.id)).approval.state, 'executed')
  assert.equal((await back(done.id, 'back-5')).code, 'request_not_waiting')
  const running = await held('running')
  await r.db.prepare("UPDATE agent_door_approvals SET state='executing' WHERE id=?").bind(running.id).run()
  assert.equal((await back(running.id, 'back-6')).code, 'request_not_waiting')
  assert.equal((await view(done.id)).state, 'executed')

  // The event of an erased request stays behind it. It is shown to nobody, and what came after it still is.
  assert.equal((await r.adopt(autonomousPolicy())).status, 200)
  const events = async () => (await r.tool('events.list', {}, { token: mine }) as any).result
  const about = async (id: string) => (await events()).structuredContent.events.some((event: { uri: string }) => event.uri.endsWith(id))
  assert.deepEqual([await about(theirs.id), await about(done.id)], [true, true])
  await r.db.prepare(`UPDATE agent_door_approvals SET saved='{"tool":"synthetic.records.write","tombstone":{"erasure_id":"synthetic"}}' WHERE id=?`).bind(theirs.id).run()
  assert.equal((await events()).isError, false)
  assert.deepEqual([await about(theirs.id), await about(done.id)], [false, true])
  // A review that somebody flagged, too.
  assert.equal((await r.adopt({ ...autonomousPolicy(), reviewers: ['role:owner'], rules: [{ id: 'all', class: '*', do: 'review' }] })).status, 200)
  const review = (await ask('reviewed'))._meta['com.runeditrun/review'].id
  assert.equal((await r.person(`/agents/api/reviews/${review}/flag`, { reason: 'Look again.' })).status, 200)
  assert.equal(await about(review), true)
  await r.db.prepare(`UPDATE agent_door_reviews SET saved='{"tool":"synthetic.records.write","tombstone":{"erasure_id":"synthetic"}}' WHERE id=?`).bind(review).run()
  assert.equal((await events()).isError, false)
  assert.equal(await about(review), false)
 } finally { await r.close() }
}
