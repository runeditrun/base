import assert from 'node:assert/strict'
import { heldPolicy } from '../conformance/crypto.mjs'
import { heldCallErasure } from '../index.ts'
import { factsStand } from '../request-reads.ts'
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
  const card = async (id: string) => (await page('/agents/approvals/' + id)).split('data-approval-summary>')[1]!.split('class="decide"')[0]!
  const asWritten = 'Hello Ada,\n\nYour refund is on its way.\nBest, &lt;Support&gt;</div>', worded = await card(first)
  assert.ok(worded.startsWith('<div class="words" data-approval-words>' + asWritten), 'the words come first, as written')
  assert.doesNotMatch(worded, /062ec1ae/, 'no raw record id beside the words')
  assert.match((await page('/agents/approvals/' + first)).split('<summary>Details</summary>')[1]!, /Widget chat: Ada Example \(062ec1ae/, 'the ids stay in the details')
  // A tool that names no words has them in their place among its items, whole, with the record's name first and its id beside them.
  const listed = await card(old)
  assert.ok(listed.startsWith('<p class="target">Ada Example</p>') && listed.includes(asWritten) && listed.includes(`ID ${chat(3)}`), listed)
  // So does a customer's name with a line break: it stands in its label, and the chat's id is there.
  const named = (await r.tool('replies.legacy', { chat: chat(6), customer: 'Ada\nExample Ltd', body: 'Short reply', idempotency_key: 'named' })).result._meta['com.runeditrun/approval'].id
  const twoLines = await card(named)
  assert.ok(twoLines.startsWith('<p class="target">Ada\nExample Ltd</p>') && twoLines.includes('<li>Short reply</li>') && twoLines.includes(`ID ${chat(6)}`) && !twoLines.includes('data-approval-words'), twoLines)
  const declined = (await decide(named, 'reject')).body.approval
  assert.equal(declined.state, 'rejected')
  const stored = () => r.db.prepare('SELECT saved FROM agent_door_approvals WHERE id=?').bind(named).first<string>('saved')
  const closed = JSON.parse((await stored())!)
  assert.deepEqual(closed.summary, declined.summary)
  assert.ok(!('items' in closed.summary) && closed.summary.withheld.includes('items'))

  // Earlier doors kept short names and messages among the items, even after dropping target.name.
  const prior = { target: { id: chat(6) }, items: ['Widget chat: Ada Example Ltd', 'Short reply'], withheld: ['target.name', 'items'] }
  await r.db.prepare("UPDATE agent_door_approvals SET saved=json_set(saved,'$.summary',json(?)) WHERE id=?").bind(JSON.stringify(prior), named).run()
  const earlierRow = await stored()
  assert.deepEqual((await view(named)).summary, declined.summary)
  assert.doesNotMatch(await page('/agents/approvals/' + named), /Ada Example Ltd|Short reply/)
  assert.equal(await stored(), earlierRow, 'reading an old request leaves its record intact')

  // What a tool lists is shown as it is written, also where a number in brackets looks like the start of an id.
  const numbered = await ask(5, 'Your order (20261224-07) is ready.', 'numbered', {}, 'replies.legacy')
  assert.match((await page('/agents/approvals/' + numbered)).split('data-approval-summary>')[1]!.split('class="decide"')[0]!, /<li>Your order \(20261224-07\) is ready\.<\/li>/)
  assert.equal((await decide(numbered, 'reject')).body.approval.state, 'rejected')

  // The agent reads what the owner reads: its own words, and that there is more. A tool can let it read the rest as well.
  const told = (await send(1, words))._meta, all = (await send(3, words, 'old', {}, 'replies.legacy'))._meta
  assert.deepEqual(told['com.runeditrun/owner-reads'], { title: 'Send a reply', subject: 'Ada Example', text: words, more: true })
  assert.deepEqual(all['com.runeditrun/owner-reads'], { title: 'Send a reply', subject: 'Ada Example', text: words, lines: [`Widget chat: Ada Example (${chat(3)})`, 'Channel: website'] })
  assert.deepEqual([told, all].map(meta => meta['com.runeditrun/untrusted']), [undefined, true])
  assert.deepEqual(JSON.parse((await send(1, words, 'reply-1', { version: '2025-11-25' })).content[0].text).owner_reads, told['com.runeditrun/owner-reads'])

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
  assert.match(done, /data-approvals-more>1 more from the same agent waits for you\. The yes here did not include it\./)
  // Only what was ticked at the press belongs to that yes: a tick set while it is being saved does not slip in, and one
  // taken back stays out. A reload keeps no tick, because its place in the list can hold a request that came in since.
  assert.ok(also.includes('type="checkbox" autocomplete="off"'))
  const box = (name: string, checked = true) => ({ checked, dataset: { also: name, revision: '1', summary: name, name } })
  const [atPress, takenBack, late] = [box('at press'), box('taken back'), box('late')], posted: string[] = []
  const answer = async (url: string) => { posted.push(url); return { ok: true, json: async () => ({ approval: { state: 'executed', approvals: [1] } }) } }
  const approveAlso = new Function('fetch', 'document', asked.slice(asked.indexOf('const went ='), asked.indexOf('// The record keeps')) + 'return approveAlso')(answer, { querySelectorAll: () => [atPress, takenBack, late].filter(item => item.checked) })
  takenBack.checked = false
  assert.equal(await approveAlso({ state: 'executed' }, [atPress, takenBack]), 'Also approved: 1 of 1. Done: 1.')
  assert.deepEqual(posted, ['at press'])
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

  // A public post waits while its audience moves. One follower more is the same decision: the yes stands, the record keeps both counts,
  // and the agent collects the answer also where the day's limit is now full.
  const audience = (n: number) => r.db.prepare("INSERT INTO test_records(id,value,version) VALUES('audience','',?) ON CONFLICT(id) DO UPDATE SET version=excluded.version").bind(n).run()
  const reach = async (id: string) => { const { classes, classes_now } = await view(id); return [classes, classes_now].map(facts => facts?.[0].facts.measure) }
  const limited = (rule: object) => ({ ...waits, rules: [waits.rules[0], { ...waits.rules[0], id: 'reach', class: 'external', seed: 'synthetic', ...rule }, { id: 'over', class: 'external', do: 'blocked' }] })
  await audience(10)
  const post = await ask(7, 'Hello all'), wide = await ask(8, 'Hello again'), sudden = await ask(9, 'Hello once more')
  await audience(11)
  const used = (await r.db.prepare("SELECT sum(json_extract(classes,'$[0].facts.measure')) AS n FROM agent_door_usage").first<{ n: number }>())!.n
  assert.equal((await r.adopt(limited({ max_per_day: used + 11 }))).status, 200)
  assert.equal((await decide(post, 'approve')).body.approval.state, 'executed')
  assert.deepEqual(await reach(post), [10, 11])
  assert.match(await page('/agents/approvals/' + post), /When this was asked: [^.]*10 recipients, for the public\. When it ran: [^.]*11 recipients, for the public\./)
  for (let i = 0; i < 2; i++) assert.equal((await send(7, 'Hello all')).structuredContent?.id, chat(7), 'collected at a full limit')
  // A policy that is stricter about today's audience refuses it, and both sides read what moved.
  assert.equal((await r.adopt(limited({ max: 10 }))).status, 200)
  const over = (await decide(wide, 'approve')).body.approval
  assert.ok(over.state === 'refused' && over.code === 'policy_blocked' && over.changed[0] === 'how many people it reaches', JSON.stringify(over))
  assert.match(await page('/agents/approvals/' + wide), /the policy blocks it\. Changed after this was asked: how many people it reaches/)
  // A thousand times the audience is another decision under any policy. The agent reads what moved and not the count.
  assert.equal((await r.adopt(waits)).status, 200)
  await audience(10_000)
  const outgrown = (await send(9, 'Hello once more')).content[0].text
  assert.match(outgrown, /how many people it reaches\. Nothing ran/)
  assert.doesNotMatch(outgrown, /10,?000/)
  assert.deepEqual([(await view(sudden)).state, ...await reach(sudden)], ['refused', 10, 10_000])
  assert.deepEqual((await sent()).filter(id => [8, 9].map(chat).includes(id)), [])
  await r.db.prepare("DELETE FROM test_records WHERE id='audience'").run()
  // An amount never moves after the yes, one person stays one, and nothing deletes more or reaches somebody else.
  for (const [cls, was, now, stands, other] of [['money', 500, 501, false], ['money', 500, 499, false], ['external', 1, 2, false], ['sensitive', 100, 110, true], ['sensitive', 100, 111, false],
    ['destructive', 5, 6, false], ['destructive', 5, 4, true], ['external', 10, 10, false, { counterparty: 'public' }]] as const) {
   const facts = (measure: number, more = {}) => [{ class: cls, facts: { measure, counterparty: 'known' as const, ...more } }]
   assert.equal(factsStand({ classes: facts(was), evidence: {} } as unknown as Parameters<typeof factsStand>[0], facts(now, other)), stands, `${cls} ${was} ${now}`)
  }
  // A later request for the same chat ran. The earlier one says so and puts the answer that repeats nothing first.
  const earlier = await ask(8, 'First wording', 'desk-8a'), newest = await ask(8, 'Second wording', 'desk-8b')
  assert.equal((await decide(newest, 'approve')).body.approval.state, 'executed')
  const beside = await page('/agents/approvals/' + earlier)
  assert.ok(beside.includes('data-approval-overtaken="ran"') && beside.includes('>Approve this one too<') && /<button type="submit" data-approval-action="reject"[^>]*>Dismiss</.test(beside))
  // Once the chat itself has moved on the earlier one can run no more: the list closes it, with its reason.
  assert.ok((await page('/agents')).includes(`data-approval-id="${earlier}"`))
  await write(8, 'The answer went out')
  assert.ok(!(await page('/agents')).includes(`data-approval-id="${earlier}"`))
  const passed = await r.db.prepare('SELECT state,result FROM agent_door_approvals WHERE id=?').bind(earlier).first<{ state: string; result: string }>()
  assert.deepEqual([passed!.state, JSON.parse(passed!.result).code], ['refused', 'revision_conflict'])
  assert.equal(JSON.parse((await send(8, 'First wording', 'desk-8a')).content[0].text).code, 'revision_conflict', 'the agent reads it too')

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
  // Erasure still clears old labels on disk. A request that still waits stays readable.
  assert.ok(!('items' in JSON.parse((await stored())!).summary))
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
  // Every call stands on its own page, each reading a line of its own, and the pages reach the first one.
  let calls = '', at: string | undefined = /href="(\/agents\/activity)"/.exec(activity)?.[1]
  while (at) { const html = await page(at); calls += html; at = /href="([^"]+)" data-older-activity/.exec(html)?.[1] }
  assert.equal(calls.split('Find pages').length - 1, 25)
  assert.equal(calls.split('<li>').length - 1, (await r.db.prepare('SELECT count(*) AS n FROM agent_door_audit').first()).n)
 } finally { await r.close() }
}
