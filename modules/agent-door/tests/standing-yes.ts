import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

const FIRST = 'synthetic.letters.first', REPLY = 'synthetic.letters.reply'
const ruled = (rule: object) => ({ ...autonomousPolicy(), rules: [{ id: 'all', class: '*', do: 'autonomous' }, { id: 'letters', class: 'external', ...rule }] })
const asks = ruled({ do: 'approval', approver: ['role:owner'], wait: 'PT1H' })

/** The first letter of a kind waits for the owner. A lasting yes lets later ones go until it is taken back, a yes to one
 * leaves nothing standing, and a stricter policy or a Stop keeps deciding. */
export async function checkStandingYes(paired: boolean) {
 const r = await runtime({ pages: true, paired })
 try {
  const policy = async (document: object, options = {}) => {
   if (paired) return assert.equal((await r.adopt(document, options)).status, 200)
   const saved = await r.fetch('/agents/api/policy', { method: 'PUT', headers: { cookie: r.c.person.cookie, Origin: r.c.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ document, revision: (await r.person('/agents/api/policy')).body.policy?.revision ?? 0 }) })
   assert.equal(saved.status, 200, await saved.clone().text())
  }
  let token = paired ? undefined : r.localToken
  // An agent keeps the person it first acted for, so whoever is the Business owner next connects one of their own.
  const connects = async (id: string, email: string) => { if (paired) token = await r.token({ email, act: { sub: id, name: id, specialist: 'operations' } }) }
  await policy(autonomousPolicy())
  const letter = async (id: string, to = 'Ada Example', body = 'Hello from us.') => (await r.tool('letters.send', { id, to, body, idempotency_key: id }, { token })).result
  const held = async (...input: Parameters<typeof letter>) => {
   const result = await letter(...input), id = result._meta['com.runeditrun/approval']?.id
   assert.ok(id, JSON.stringify(result))
   return id as string
  }
  const page = async (path: string) => (await r.fetch(path, { headers: { cookie: r.c.person.cookie } })).text()
  const view = async (id: string) => (await r.person('/agents/api/approvals/' + id)).body.approval
  const decide = async (id: string, action: string, extra = {}) => {
   const { revision, summary_sha256 } = await view(id)
   return r.person(`/agents/api/approvals/${id}/${action}`, { revision, summary_sha256, ...extra })
  }
  const sent = async () => (await r.db.prepare('SELECT id FROM test_sent ORDER BY rowid').all<{ id: string }>()).results.map(row => row.id)
  const kinds = async () => Object.fromEntries((await r.mcp('tools/list', {}, { token })).result.tools.find((tool: { name: string }) => tool.name === 'synthetic.letters.send')
   ._meta['com.runeditrun/standing'].map((kind: { surface: string; yes: string }) => [kind.surface, kind.yes]))
  const standing = async () => (await r.person('/agents/api/standing')).body.standing

  // The form shows what holds before any policy is saved. A change to one answer leaves the first letter waiting, and allowing all is one answer.
  if (!paired) {
   await r.db.prepare('UPDATE agent_door_state SET local_document=NULL,local_revision=0 WHERE id=1').run()
   const form = async () => {
    const html = /<form [^>]*data-create-policy[\s\S]*?<\/form>/.exec(await page('/agents'))![0]
    return { unnamed: JSON.parse(/data-policy-unnamed="([^"]*)"/.exec(html)![1]!.replaceAll('&quot;', '"')),
     shown: Object.fromEntries([...html.matchAll(/data-policy-class="(\w+)"[\s\S]*?<\/select>/g)].map(([select, cls]) => [cls, /value="(\w+)" selected/.exec(select)?.[1]])) }
   }
   // What the page sends on Save: a named rule for each answer, and the form's own rules where customer sends stay unnamed.
   const save = async (changed: Record<string, string>) => {
    const { unnamed, shown } = await form(), all = { ...shown, ...changed }, named = Object.entries(all).filter(([, answer]) => answer !== 'unnamed')
    await policy({ ...autonomousPolicy(), reviewers: ['role:owner'], rules: [...named.map(([cls, answer]) => ({ id: cls, class: cls, do: answer })), ...named.length < Object.keys(all).length ? unnamed : []] })
    assert.deepEqual((await form()).shown, all)
   }
   const { shown } = await form()
   assert.equal(shown.external, 'unnamed')
   await save({ standard: 'review' })
   assert.deepEqual(await kinds(), { [FIRST]: 'needed', [REPLY]: 'needed' })
   assert.equal((await decide(await held('form'), 'reject')).body.approval.state, 'rejected')
   await save({ external: 'autonomous' })
   assert.deepEqual(await kinds(), { [FIRST]: 'not_needed', [REPLY]: 'not_needed' })
   // An owner who allowed all before keeps that through another change, and can ask for the first of each kind again.
   await save({ standard: 'autonomous' })
   assert.deepEqual(await kinds(), { [FIRST]: 'not_needed', [REPLY]: 'not_needed' })
   await save({ external: 'unnamed' })
   assert.deepEqual(await kinds(), { [FIRST]: 'needed', [REPLY]: 'needed' })
   // A kind of action the tool gains later is never allowed by that policy without a question.
   assert.ok(['money', 'live'].every(cls => !(cls in shown)))
   const { document } = (await r.person('/agents/api/policy')).body
   for (const cls of ['money', 'live']) assert.equal(document.rules.find((rule: { class: string }) => rule.class === cls).do, 'approval')
   await policy(autonomousPolicy())
  }

  // The open policy lets it run, and the door still asks once. The agent knew before it called. A no sends nothing.
  assert.deepEqual(await kinds(), { [FIRST]: 'needed', [REPLY]: 'needed' })
  const refused = await held('no', 'Example, Ada <ada@example.com>; Example, Bo <bo@example.com>')
  assert.match(await page('/agents/approvals/' + refused), /<li>Example, Ada &lt;ada@example\.com&gt;<\/li><li>Example, Bo &lt;bo@example\.com&gt;<\/li>/)
  assert.equal((await decide(refused, 'reject')).body.approval.state, 'rejected')
  assert.deepEqual(await sent(), [])

  // Today's form, which names no yes, covers one letter. So does a yes to this one only. The next one asks again.
  const today = await held('today'), asked = await page('/agents/approvals/' + today)
  // The yes to this one is the first button and the one that stands out. The lasting one and Decline say what they do.
  const buttons = [...asked.split('class="decide"')[1]!.matchAll(/<button [^>]*>/g)].map(match => /(?:value="|action=")(\w+)"/.exec(match[0])![1] + (match[0].includes('secondary') ? ' quiet' : ''))
  assert.deepEqual(buttons, ['once', 'standing quiet', 'reject quiet'])
  assert.match(asked, /aria-describedby="decline-does">Decline/)
  assert.match(asked, /Decline closes this request and nothing is done/)
  assert.match(asked, /Agents may send a first letter to somebody who never wrote to us\./)
  assert.equal((await decide(today, 'approve')).body.approval.state, 'executed')
  const only = await held('only')
  assert.equal((await decide(only, 'approve', { yes: 'always' })).status, 400)
  assert.equal((await decide(only, 'approve', { yes: 'once' })).body.approval.state, 'executed')
  assert.match(await page('/agents/approvals/' + only), /Your yes covered this one only/)
  const receipt = (await letter('only'))._meta['com.runeditrun/receipt']
  assert.ok(receipt.yes === 'once' && !receipt.standing_approval)
  assert.deepEqual(await standing(), [])

  // A lasting yes pressed twice sends once. The one already waiting is offered and not released.
  const waiting = await held('waiting', 'Bo Example'), lasting = await held('lasting')
  const beside = (await page('/agents/approvals/' + lasting)).split('data-also-waiting')[1]!
  assert.ok(beside.includes(waiting) && beside.indexOf('value="once">') < beside.indexOf('value="standing" class="secondary">') && beside.includes('value="once">'))
  const presses = await Promise.all([decide(lasting, 'approve', { yes: 'standing' }), decide(lasting, 'approve', { yes: 'standing' })])
  assert.ok(presses.some(press => press.status === 200), JSON.stringify(presses))
  assert.deepEqual(await sent(), ['today', 'only', 'lasting'])
  const [row, ...more] = await standing()
  assert.ok(row.in_force && row.surface === FIRST && row.granted_by_approval === lasting && !more.length)
  assert.equal((await view(waiting)).state, 'pending')
  const after = await page('/agents/approvals/' + lasting), agents = await page('/agents')
  assert.ok(after.includes(`href="/agents/standing/${row.id}"`) && agents.includes(`data-standing-id="${row.id}"`))
  assert.match(await page('/agents/standing/' + row.id), /data-standing-state="in-force"/)

  // Later ones go unasked, and only of that kind. A step in something already agreed is no first approach.
  assert.deepEqual(await kinds(), { [FIRST]: 'standing', [REPLY]: 'needed' })
  const unasked = await letter('unasked', 'Cy Example')
  assert.ok(!unasked.isError && unasked._meta['com.runeditrun/receipt'].yes === 'standing' && unasked._meta['com.runeditrun/receipt'].standing_approval === row.id)
  await r.db.batch([['Di Example', 'wrote-first'], ['Ed Example', 'agreed']].map(([id, value]) => r.db.prepare('INSERT INTO test_records(id,value,version) VALUES(?,?,1)').bind(id, value)))
  // The owner reads which lasting yes let it go, and that nobody asked.
  const activity = async () => (await page('/agents')).split('id="activity-title"')[1]!
  assert.match(await activity(), /Ran without asking, on the owner’s lasting yes: Agents may send a first letter to somebody who never wrote to us ·/)
  const reply = await held('reply', 'Di Example')
  assert.equal((await view(reply)).standing.surface, REPLY)
  assert.ok(!(await letter('agreed', 'Ed Example')).isError)

  // Taken back, the next one waits again. Repeating the take-back changes nothing.
  for (let i = 0; i < 2; i++) assert.equal((await r.person(`/agents/api/standing/${row.id}/take-back`, {})).body.standing.in_force, false)
  assert.equal(await r.db.prepare("SELECT count(*) AS n FROM test_contexts WHERE kind='checkpoint'").first('n'), 1, 'an older archive cannot bring it back')
  const again = await held('again')
  assert.match(await page('/agents/standing/' + row.id), /data-standing-state="taken-back"/)
  assert.deepEqual(await sent(), ['today', 'only', 'lasting', 'unasked', 'agreed'])

  // Under a policy that asks each time, a lasting yes read on the old page does nothing and is not used up.
  await policy(asks)
  const changed = await decide(again, 'approve', { yes: 'standing' })
  assert.ok(changed.status === 409 && changed.body.code ==='approval_effect_changed', JSON.stringify(changed))
  assert.equal((await view(again)).state, 'pending')
  assert.doesNotMatch(await page('/agents/approvals/' + again), /value="standing"/)
  assert.equal((await decide(again, 'approve', { yes: 'once' })).body.approval.state, 'executed', 'waiting requests live through a policy that still allows them')
  const each = await held('each')
  assert.equal((await view(each)).standing, undefined)
  assert.equal((await decide(each, 'approve', { yes: 'standing' })).status, 409)
  assert.equal((await decide(each, 'approve')).body.approval.state, 'executed')
  assert.deepEqual(await standing().then((rows: Array<{ revoked_at: string | null }>) => rows.filter(item => !item.revoked_at)), [])

  // A daily cap decides alone: under it nothing is asked, and above it nothing goes out.
  const capped = ruled({ seed: 'synthetic', do: 'autonomous', max_per_day: (await sent()).length + 1 })
  await policy({ ...capped, rules: [...capped.rules, { id: 'over', class: 'external', do: 'blocked' }] })
  assert.ok(!(await letter('capped')).isError)
  assert.equal((await letter('over'))._meta['com.runeditrun/error'].code, 'policy_blocked')

  // A rule that names customer sends is the owner's yes already. Scoped to another tool or agent, or gone, it is not.
  const rows = (await standing()).length
  await policy(ruled({ do: 'autonomous' }))
  assert.deepEqual(await kinds(), { [FIRST]: 'not_needed', [REPLY]: 'not_needed' })
  const named = await letter('named')
  assert.ok(!named.isError && !named._meta['com.runeditrun/receipt'], JSON.stringify(named))
  assert.equal((await standing()).length, rows)
  assert.match(await activity(), /Ran without asking, as the policy allows \(rule letters\) ·/)
  for (const scope of [{ seed: 'another-tool' }, { agent: 'another-agent' }, { specialist: 'another-specialist' }]) {
   await policy(ruled({ ...scope, do: 'autonomous' }))
   assert.deepEqual(await kinds(), { [FIRST]: 'needed', [REPLY]: 'needed' })
   await held('scoped-' + Object.keys(scope)[0])
  }
  // Named for the people a company knows, it leaves the first letter to somebody new to the owner. Named for new ones, it covers that letter.
  await policy(ruled({ counterparty: 'known', do: 'autonomous' }))
  assert.deepEqual(await kinds(), { [FIRST]: 'needed', [REPLY]: 'needed' })
  await held('to-somebody-new')
  await policy(ruled({ counterparty: 'new', do: 'autonomous' }))
  assert.ok(!(await letter('new-by-name')).isError)
  await policy(autonomousPolicy())
  await held('unnamed')

  // Only silence keeps the first ask: a bare review rule and a limited `*` rule name no customer sends.
  await policy({ ...autonomousPolicy(), reviewers: ['role:owner'], rules: [{ id: 'all', class: '*', do: 'review' }] })
  await held('reviewed')
  await policy({ ...autonomousPolicy(), rules: [{ id: 'all', class: '*', do: 'autonomous' }, { id: 'inside', class: '*', counterparty: 'internal', do: 'blocked' }] })
  await held('limited')

  // A send the tool refuses after the yes went nowhere: it leaves no lasting yes behind.
  await policy(autonomousPolicy())
  const nowhere = await held('nowhere')
  await r.db.prepare('CREATE TRIGGER test_unsent BEFORE INSERT ON test_sent BEGIN SELECT RAISE(IGNORE); END').run()
  assert.equal((await decide(nowhere, 'approve', { yes: 'standing' })).body.approval.state, 'refused')
  await r.db.prepare('DROP TRIGGER test_unsent').run()
  assert.deepEqual(await standing().then((rows: Array<{ revoked_at: string | null }>) => rows.filter(item => !item.revoked_at)), [])
  await held('after-nowhere')

  // The tool refuses the yes before or in its own write, for a reason that ends by itself. Nothing ran and the yes is not used up: the
  // owner and the agent read why and from when, and the next yes sends the same words once.
  const fault = (step: string, value: object) => r.db.prepare('INSERT INTO test_records(id,value,version) VALUES(?,?,1)').bind('fault:' + step, JSON.stringify(value)).run()
  const mended = () => r.db.prepare("DELETE FROM test_records WHERE id LIKE 'fault:%'").run()
  const opens = new Date(r.c.now + 3_600_000).toISOString(), closed = { code: 'outside_sending_hours', message: 'Letters go from nine.', again_from: opens, untrusted: true }
  const active = async () => (await standing()).filter((item: { revoked_at: string | null }) => !item.revoked_at)
  for (const step of ['classify', 'run']) {
   const id = 'closed-' + step, early = await held(id, 'ada@example.com'), was = await sent()
   await fault(step, closed)
   const press = await decide(early, 'approve', { yes: 'standing' })
   assert.ok(press.status === 409 && press.body.code === closed.code && press.body.again_from === opens, JSON.stringify(press))
   const waits = await view(early), shown = await page('/agents/approvals/' + early)
   assert.deepEqual([waits.state, waits.approvals, await sent(), await active()], ['pending', [], was, []])
   assert.ok(shown.includes(closed.message) && shown.includes(`datetime="${opens}"`) && shown.includes('value="standing"'))
   await mended()
   // The refusal repeats a stranger's words, and the agent is told so wherever it reads them.
   const { _meta: meta } = await letter(id, 'ada@example.com')
   assert.deepEqual([meta['com.runeditrun/approval'].returned.again_from, meta['com.runeditrun/untrusted']], [opens, true])
   // A press that comes after the send reads the closed record. The one that sent says to whom.
   const done = (await Promise.all([decide(early, 'approve', { yes: 'standing' }), decide(early, 'approve', { yes: 'standing' })])).find(press => press.body.approval?.to)!
   assert.deepEqual([await sent(), (await active()).length, done.body.approval.to], [[...was, id], 1, ['ada@example.com']])
   // The tool says in one sentence what it did: on the page, in the activity list and to the agent.
   const did = 'Posted to ada@example.com at nine.'
   for (const path of ['/agents/approvals/' + early, '/agents']) assert.ok((await page(path)).includes('Approved. ' + did), path)
   assert.ok((await letter(id, 'ada@example.com')).content.some((item: { text?: string }) => item.text === did))
   await r.person(`/agents/api/standing/${(await active())[0].id}/take-back`, {})
  }
  // A person erased while a yes to write to them is being refused: the request does not wait again, and names them no more.
  const erased = await held('erased', 'eve@example.com')
  await fault('run', { ...closed, message: 'It is late for eve@example.com.', erase: 'eve@example.com' })
  assert.equal((await decide(erased, 'approve')).status, 200)
  await mended()
  assert.equal((await letter('erased', 'eve@example.com'))._meta['com.runeditrun/error'].code, 'subject_erased')
  assert.doesNotMatch(JSON.stringify(await r.db.prepare('SELECT * FROM agent_door_approvals WHERE id=?').bind(erased).first()), /eve@/)
  // A refusal about the letter itself ends the request in the tool's words. A crash ends it without them.
  for (const [value, code] of [[{ code: 'recipient_refused', message: 'Ada asked for no letters.', untrusted: true }, 'recipient_refused'], [{ message: 'synthetic internals' }, 'execution_failed']] as const) {
   const ends = await held('ends-' + code)
   await fault('classify', value)
   assert.deepEqual([(await decide(ends, 'approve')).body.approval.state, (await view(ends)).code], ['refused', code])
   assert.equal((await page('/agents/approvals/' + ends)).includes(value.message), code === 'recipient_refused')
   await mended()
   const told = await letter('ends-' + code)
   assert.deepEqual([told._meta['com.runeditrun/error'].code, told._meta['com.runeditrun/untrusted']], [code, code === 'recipient_refused' || undefined])
   assert.ok(!JSON.stringify(told).includes('synthetic internals'))
  }

  // A letter that leaves later: the page says when and where to stop it, and once the time is over that it does not know what came of it.
  const leaves = new Date(r.c.now + 60_000).toISOString(), planned = await held('planned', 'Ada Example', `For ${leaves}`)
  assert.equal((await decide(planned, 'approve')).body.approval.planned.at, leaves)
  const before9 = await page('/agents/approvals/' + planned)
  assert.ok(before9.includes('Approved, for a later time') && before9.includes(`Planned for <time datetime="${leaves}"`) && before9.includes(`href="${r.c.origin}/letters/planned"`))
  assert.match((await letter('planned', 'Ada Example', `For ${leaves}`)).content.at(-2).text, /planned for/)
  await r.setNow(Date.parse(leaves))
  assert.match(await page('/agents/approvals/' + planned), /does not know whether it happened/)
  // The yes comes after the time the letter was for: nothing was done, and both read what to do next.
  const late = await held('late')
  await fault('run', { code: 'request_invalid', message: 'Synthetic: the time is over.', too_late_since: leaves })
  assert.deepEqual([(await decide(late, 'approve')).body.approval.state, (await view(late)).late], ['refused', leaves])
  const missed = await page('/agents/approvals/' + late)
  assert.ok(missed.includes('The yes came too late. Nothing was done') && missed.includes(`This was for <time datetime="${leaves}"`) && !missed.includes('request invalid'))
  assert.match(JSON.parse((await letter('late')).content[0].text).next, /a time that is still to come/)
  await mended()

  // A daily limit used up: the page offers no yes that would be refused, and none that would end the request.
  const last = await held('last'), used = (await r.db.prepare('SELECT count(*) AS n FROM agent_door_usage').first<{ n: number }>())!.n
  const daily = (over: object) => ({ ...autonomousPolicy(), rules: [{ id: 'few', class: '*', seed: 'synthetic', do: 'autonomous', max_per_day: used }, { id: 'over', class: '*', ...over }] })
  await policy(daily({ do: 'approval', approver: ['role:owner'], wait: 'PT1H' }))
  assert.doesNotMatch(await page('/agents/approvals/' + last), /value="standing"/)
  await policy(daily({ do: 'blocked' }))
  assert.equal((await view(last)).over, 'limit_used_up')
  assert.equal((await decide(last, 'approve')).status, 409)
  assert.equal((await view(last)).state, 'pending')

  // A limit that other work filled since then asks somebody else today. The owner's yes ends nothing, and counts tomorrow.
  const byRole = (id: string, role: string) => ({ id, class: '*', do: 'approval', approver: ['role:' + role], wait: 'P3D' })
  const shared = { ...autonomousPolicy(), rules: [{ ...byRole('few', 'owner'), seed: 'synthetic', max_per_day: used + 1 }, byRole('over', 'editor')] }
  await policy(shared)
  const filled = await held('filled', 'Known'), first = await held('first', 'Known')
  assert.equal((await decide(first, 'approve', { yes: 'once' })).body.approval.state, 'executed')
  const press = await decide(filled, 'approve', { yes: 'once' })
  assert.ok(press.status === 409 && press.body.code === 'policy_blocked' && press.body.again_from, JSON.stringify(press))
  assert.equal((await view(filled)).state, 'pending')
  await r.setNow(Date.parse(press.body.again_from))
  await policy(shared)
  const tomorrow = await decide(filled, 'approve', { yes: 'once' })
  assert.equal(tomorrow.body.approval?.state, 'executed', JSON.stringify(tomorrow))

  // Stop wins over a lasting yes that stands and over one being given.
  await policy(autonomousPolicy())
  const stopping = await held('stopping')
  assert.equal((await decide(await held('stands'), 'approve', { yes: 'standing' })).body.approval.state, 'executed')
  const before = await sent()
  assert.equal((await r.person('/agents/api/pause', { paused: true })).status, 200)
  assert.equal((await letter('stopped'))._meta['com.runeditrun/error'].code, 'agents_paused')
  assert.equal((await decide(stopping, 'approve', { yes: 'standing' })).body.approval.state, 'refused')
  assert.deepEqual(await sent(), before)
  assert.ok((await standing()).every((item: { in_force: boolean }) => !item.in_force))

  // Another owner sees what goes out unasked and who said yes to it. Only the person who did takes it back.
  assert.equal((await r.person('/agents/api/pause', { paused: false })).status, 200)
  const [stands] = await active(), path = '/agents/standing/' + stands.id, email = 'synthetic-base-2@example.com'
  await r.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES('second',?,'Second Owner','owner','active',1,?)").bind(email, r.c.now + 1).run()
  const second = { cookie: await r.signIn(email) }, seen = async (at: string, headers = second) => (await r.fetch(at, { headers })).text()
  const [theirs] = (await r.person('/agents/api/standing', undefined, second)).body.standing
  assert.deepEqual([theirs.id, theirs.in_force, theirs.given_by.name], [stands.id, true, 'Synthetic Person'])
  for (const at of ['/agents', path]) assert.ok((await seen(at)).includes('Synthetic Person said yes') && !(await seen(at)).includes('take-back'), at)
  assert.equal((await r.person(`/agents/api/standing/${stands.id}/take-back`, {}, second)).status, 403)
  assert.ok((await seen(path, { cookie: r.c.person.cookie })).includes('take-back'))

  // It ends with its giver's ownership, also when that is given back. So does what they read of a request that others decide.
  const asking = await held('asking', 'Di Example'), giver = stands.given_by.id
  const change = (set: string) => r.db.prepare(`UPDATE oa_operators SET ${set} WHERE id=?`).bind(giver).run()
  await change("role='admin'")
  const lesser = { cookie: await r.signIn(r.c.person.email) }
  assert.equal((await r.person('/agents/api/approvals/' + asking, undefined, lesser)).status, 403)
  await connects('agent-of-second', email)
  await held('stepped-down')
  await change("role='owner'")
  await connects('agent-of-first', r.c.person.email)
  const back = { cookie: await r.signIn(r.c.person.email) }
  assert.equal((await r.person('/agents/api/approvals/' + asking, undefined, back)).body.approval.state, 'pending')
  await held('back-again')
  assert.match(await seen(path, back), /data-standing-state="not-in-use"/)

  // The Business owner is the first owner who is active here. With that one switched off, the next one answers.
  if (!paired) return
  await change("status='inactive'")
  await connects('agent-of-second', email)
  const at = '/agents/api/approvals/' + await held('switched-off'), { approval } = (await r.person(at, undefined, second)).body
  assert.equal(approval.prepared_by.for.id, 'second')
  const { revision, summary_sha256 } = approval
  assert.equal((await r.person(at + '/approve', { revision, summary_sha256, yes: 'standing' }, second)).body.approval.state, 'executed')
  assert.ok(!(await letter('unasked-again')).isError)
 } finally { await r.close() }
}
