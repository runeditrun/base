import assert from 'node:assert/strict'
import { heldPolicy } from '../conformance/crypto.mjs'
import { heldCallErasure } from '../index.ts'
import { runtime } from './runtime.mjs'

const chat = (n: number) => `062ec1ae-0000-4000-8000-00000000000${n}`

/** The owner answers an agent's replies: he sees the words, a yes releases what he chose and nothing after it, and the
 * agent reads why he said no. */
export async function checkOwnerDecisions() {
 const r = await runtime({ pages: true })
 try {
  const only = heldPolicy(), waits = { ...only, rules: [only.rules[0]] }
  assert.equal((await r.adopt(waits)).status, 200)
  const send = async (n: number, body: string, key = 'reply-' + n, options = {}, tool = 'replies.send') =>
   (await r.tool(tool, { chat: chat(n), customer: 'Ada Example', body, idempotency_key: key }, options)).result
  const ask = async (...input: Parameters<typeof send>) => (await send(...input))._meta['com.runeditrun/approval'].id as string
  const page = async (path: string) => (await r.fetch(path, { headers: { cookie: r.c.person.cookie } })).text()
  const view = async (id: string) => (await r.person('/agents/api/approvals/' + id)).body.approval
  const decide = async (id: string, action: string, extra = {}) => {
   const { revision, summary_sha256 } = await view(id)
   return r.person(`/agents/api/approvals/${id}/${action}`, { revision, summary_sha256, ...extra })
  }
  const sent = async () => (await r.db.prepare('SELECT id FROM test_sent ORDER BY rowid').all<{ id: string }>()).results.map(row => row.id)
  const words = 'Hello Ada,\n\nYour refund is on its way.\nBest, <Support>'

  const first = await ask(1, words), second = await ask(2, 'Second reply'), old = await ask(3, words, 'old', {}, 'replies.legacy')
  for (const id of [first, old]) {
   const html = await page('/agents/approvals/' + id), request = html.split('data-approval-summary>')[1]!.split('class="decide"')[0]!
   assert.ok(request.startsWith('<div class="words" data-approval-words>Hello Ada,\n\nYour refund is on its way.\nBest, &lt;Support&gt;</div>'), 'the words come first, as written')
   assert.doesNotMatch(request, /062ec1ae/, 'no raw record id beside the words')
   assert.match(html.split('<summary>Details</summary>')[1]!, /Widget chat: Ada Example \(062ec1ae/, 'the ids stay in the details')
  }

  // What a tool lists is shown as it is written, also where a number in brackets looks like the start of an id.
  const numbered = await ask(5, 'Your order (20261224-07) is ready.', 'numbered', {}, 'replies.legacy')
  assert.match((await page('/agents/approvals/' + numbered)).split('data-approval-summary>')[1]!.split('class="decide"')[0]!, /<li>Your order \(20261224-07\) is ready\.<\/li>/)
  assert.equal((await decide(numbered, 'reject')).body.approval.state, 'rejected')

  // The other reply of this kind is offered with its own evidence. The one from another tool is not.
  const asked = await page('/agents/approvals/' + first), also = asked.split('data-also-waiting')[1]!.split('<summary>')[0]!
  assert.ok(also.includes(second) && also.includes('Second reply') && also.includes((await view(second)).summary_sha256))
  assert.ok(!also.includes(old) && !also.includes(first) && !also.includes(' checked'))
  assert.match(asked, /Approve covers this request and any you tick below/)
  assert.match(await page('/agents/approvals/' + old), /Approve covers only this request/)

  // A yes to one leaves nothing standing: its neighbour and the next reply still wait.
  assert.equal((await decide(first, 'approve')).body.approval.state, 'executed')
  assert.deepEqual(await sent(), [chat(1)])
  const done = await page('/agents/approvals/' + first)
  assert.match(done, /What stands now/)
  assert.ok(done.includes(`href="${r.c.origin}/replies/${chat(1)}"`) && !done.includes('synthetic://reply') && done.includes('/agents/approvals/' + second))
  const later = await ask(4, 'Third reply')
  assert.deepEqual(await sent(), [chat(1)])

  // The desk has one revision for all its chats. Other replies move it on, and a yes still counts until this chat changes.
  const seen = (await sent()).length
  const reply = async (n: number, key = 'desk-' + n) => (await r.tool('replies.send', { chat: chat(n), customer: 'Ada Example', body: 'Reply', idempotency_key: key, expected_revision: seen })).result
  const write = (n: number, value: string) => r.db.prepare("INSERT INTO test_records(id,value,version) VALUES(?,?,1) ON CONFLICT(id) DO UPDATE SET value=excluded.value,version=version+1").bind(chat(n), value).run()
  const [steady, answered] = [(await reply(5))._meta['com.runeditrun/approval'].id, (await reply(6))._meta['com.runeditrun/approval'].id]
  await r.db.prepare("INSERT INTO test_sent(id) VALUES('elsewhere')").run()
  assert.equal((await decide(steady, 'approve')).body.approval.state, 'executed')
  assert.equal((await sent()).filter(id => id === chat(5)).length, 1)
  await write(6, 'The customer wrote again')
  const ended = (await decide(answered, 'approve')).body.approval
  assert.ok(ended.state === 'refused' && ended.code === 'revision_conflict' && ended.changed[0] === 'the chat')
  assert.ok((await page('/agents/approvals/' + answered)).includes('Refused. Changed after this was asked: the chat'))
  assert.match(JSON.parse((await reply(6)).content[0].text).message, /the chat\. Nothing ran/)
  assert.ok(!(await sent()).includes(chat(6)))
  // Asked again in one call: what has lapsed closes with its reason, and only the new request waits.
  const lapsed = await ask(6, 'Reply', 'desk-6b')
  await write(6, 'And again')
  const again = await ask(6, 'A better reply', 'desk-6c')
  assert.deepEqual([await view(lapsed), await view(again)].map(item => [item.state, item.changed]), [['refused', ['the chat']], ['pending', undefined]])
  await write(6, 'Once more')
  assert.equal(JSON.parse((await send(6, 'A better reply', 'desk-6c')).content[0].text).code, 'revision_conflict', 'the agent reads it before anybody pressed')
  assert.equal((await view(again)).state, 'refused')

  // An older client learns that it waits. A second request about the same chat marks the first.
  const legacy = (await send(4, 'Third reply', 'reply-4', { version: '2025-11-25' })), waiting = JSON.parse(legacy.content[0].text)
  assert.ok(legacy.isError && waiting.code === 'approval_required' && waiting.status === 'pending' && waiting.approval.id === later)
  await ask(4, 'Third reply, corrected', 'reply-4b')
  assert.equal((await page('/agents')).split('data-approval-overtaken').length, 2)

  // A no with a reason reaches the agent that asked, and goes with the person it names.
  const reason = 'ada.private@example.com already has an answer.\nDo not write again.'
  assert.equal((await decide(second, 'reject', { reason: 'x'.repeat(1001) })).status, 400)
  assert.equal((await decide(second, 'reject', { reason: 1 })).status, 400)
  assert.equal((await decide(second, 'reject', { reason })).body.approval.state, 'rejected')
  assert.ok((await page('/agents/approvals/' + second)).includes(reason))
  const refused = JSON.parse((await send(2, 'Second reply')).content[0].text)
  assert.ok(refused.code === 'approval_rejected' && refused.reason === reason && refused.message.includes(reason))
  assert.equal((await decide(old, 'reject')).body.approval.declined.reason, undefined, 'today\'s form still declines')
  await r.db.batch(heldCallErasure(r.db, ['ada.private@example.com'], r.c.now))
  for (const table of ['approvals', 'calls', 'audit', 'events']) assert.ok(!JSON.stringify((await r.db.prepare(`SELECT * FROM agent_door_${table}`).all()).results).includes('ada.private'), table)
  // A label of an answered request can name somebody whom its record no longer identifies. A request that still waits stays readable.
  const { summary, state } = await view(first)
  assert.deepEqual([state, summary.target.id, 'items' in summary, summary.withheld.filter((part: string) => part === 'items').length], ['executed', chat(1), false, 1])
  assert.match(JSON.stringify((await view(later)).summary), /Ada Example/)
  assert.equal(JSON.parse((await send(2, 'Second reply')).content[0].text).code, 'subject_erased')

  // Repeated reading is one folded line, and the work stays in view under its name.
  assert.equal((await r.adopt()).status, 200)
  for (let i = 0; i < 25; i++) await r.tool('pages.find', {})
  const activity = (await page('/agents')).split('id="activity-title"')[1]!.split('</section>')[0]!
  assert.match(activity, /Reading by agents: 25 times/)
  assert.equal(activity.split('Find pages').length, 2)
  assert.match(activity.split('<details')[0]!, /Send a reply: /)
 } finally { await r.close() }
}
