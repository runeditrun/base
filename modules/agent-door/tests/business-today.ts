import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import { checkTodayAnswers } from './today-answers.ts'
import { runtime } from './runtime.mjs'

const APPROVAL = '/api/rer/native-approval-read', STANDING = '/api/rer/standing-approvals-read', FIRST = 'synthetic.letters.first'
const OWNER = { 'Rer-Native-Approval-Owner-Authority': 'v1', 'Rer-Native-Approval-Policy-Change': 'v1' }, SHOWN = { 'Rer-Business-Today': 'v1' }

/** The owner's Business puts a waiting call on their Today: the agent carries the ids, and the Business reads the words, the state and the
 * lasting yeses here with signed pulls. A pull for anybody or anything else reads nothing, and no read changes anything. */
export async function checkBusinessToday() {
 const r = await runtime({ pages: true })
 try {
  const allow = autonomousPolicy(), external = (rule: object) => ({ ...allow, rules: [...allow.rules, { id: 'letters', class: 'external', ...rule }] })
  assert.equal((await r.adopt(allow, { seq: 0 })).status, 200)
  const letter = async (id: string, options = {}, says = {}) => (await r.tool('letters.send', { id, to: 'Ada Example', body: 'Hello from us.\n\nSecond paragraph.', ...says, idempotency_key: id }, options)).result
  const held = async (id: string, says = {}) => {
   const request = (await letter(id, {}, says))._meta['com.runeditrun/business-request']
   assert.equal(request?.tool, 'native_approval.reference')
   return request.arguments
  }
  const pull = async (path: string, typ: string, claims: object, headers = {}) => {
   const iat = Math.floor(r.c.now / 1000)
   const response = await r.post(path, { pull: await r.sign(typ, { v: 1, iss: r.c.signer.issuer, aud: r.c.origin, sub: r.c.signer.installationId, business: r.c.business,
    owner: r.c.person.sub, jti: crypto.randomUUID(), iat, exp: iat + 60, ...claims }) }, { Origin: '', ...headers })
   return { status: response.status, headers: response.headers, body: await response.json() as any }
  }
  const read = (c: any, headers: object = { ...OWNER, ...SHOWN }, claims = {}) => pull(APPROVAL, 'rer-native-approval-read+jwt', { manager: c.actor, approval: c.id, decision: c.decision, ...claims }, headers)
  const optIn = { ...OWNER, ...SHOWN, 'Rer-Native-Approval-Press': 'v1' }
  const privateRead = (c: any) => read(c, optIn, { press: true })
  const kinds = (headers = SHOWN, claims = {}) => pull(STANDING, 'rer-standing-approvals-read+jwt', claims, headers)
  const decide = async (id: string, action: string, extra = {}) => {
   const { revision, summary_sha256 } = (await r.person('/agents/api/approvals/' + id)).body.approval
   return r.person(`/agents/api/approvals/${id}/${action}`, { revision, summary_sha256, ...extra })
  }

  // The held answer says what to pass on, in ids only. The same call again answers the same, also for clients that read plain text.
  const asked = await held('first')
  assert.ok(!JSON.stringify(asked).includes('Ada') && !JSON.stringify(asked).includes('Hello'))
  // Before the yes the agent reads the class and no measured fact. The owner's Business reads the facts below.
  assert.deepEqual([asked.tool, asked.business, asked.owner, asked.classes], ['synthetic.letters.send', r.c.business, r.c.person.sub, [{ class: 'external', facts: {} }]])
  assert.deepEqual(await held('first'), asked)
  const older = await letter('first', { version: '2025-11-25' }), said = JSON.parse(older.content[0].text)
  assert.deepEqual(said.business_request.arguments, asked)
  assert.match(said.next, /connected to the company's Business and it lists native_approval\.reference.*Without that tool, give the owner the link/)

  // The Business reads whom it is for, the exact words and what a lasting yes allows. One that does not ask for them gets the older answer.
  const probe = await read(asked), open = await privateRead(asked)
  assert.equal(probe.headers.get('Rer-Native-Approval-Press'), 'v1')
  assert.deepEqual(probe.body.ask, { title: open.body.ask.title, more: true })
  assert.ok(!('press' in probe.body))
  assert.equal((await read(asked, optIn)).status, 401)
  assert.equal((await read(asked, undefined, { press: true })).status, 401)
  assert.deepEqual([open.status, open.body.state, open.body.standing, open.body.classes, open.body.act_by <= open.body.lease_expires_at], [200, 'pending', true, [{ class: 'external', facts: { measure: 1, counterparty: 'new' } }], true])
  assert.deepEqual(open.body.ask, { title: open.body.ask.title, subject: 'Ada Example', text: 'Hello from us.\n\nSecond paragraph.', allows: 'Agents may send a first letter to somebody who never wrote to us.' })
  // A character that changes the reading direction is written out where it stands, as on the approval page. Arabic, Hebrew and Persian stay as written.
  const turned = await held('turned', { to: 'Ada \u202Egnp.exe', body: 'Pay \u2066100\u2069 to Bo.\n\nمرحبا بك، שלום עולם، می\u200Cخواهم' }), { ask } = (await privateRead(turned)).body
  assert.deepEqual([ask.subject, ask.text], ['Ada ⟨U+202E⟩gnp.exe', 'Pay ⟨U+2066⟩100⟨U+2069⟩ to Bo.\n\nمرحبا بك، שלום עולם، می\u200Cخواهم'])
  for (const key of ['business', 'installation', 'owner', 'native_owner', 'actor', 'tool', 'rule', 'decision', 'summary_sha256', 'effect']) assert.equal(open.body[key], asked[key], key)
  const plain = (await read(asked, {})).body
  assert.ok(plain.state === 'pending' && !('ask' in plain) && !('classes' in plain) && !('owner_authority' in plain) && !('decided_under' in plain))
  for (const claims of [{ business: 'another' }, { owner: 'another' }, { manager: 'another' }, { decision: crypto.randomUUID() }, { approval: crypto.randomUUID() }])
   assert.deepEqual([(await read(asked, undefined, claims)).status, Object.keys((await read(asked, undefined, claims)).body)], [404, ['code']])
  for (const claims of [{ sub: 'another' }, { aud: 'https://another.invalid' }, { exp: Math.floor(r.c.now / 1000) + 3600 }, { extra: 1 }])
   assert.equal((await read(asked, undefined, claims)).status, 401)
  assert.equal((await pull(APPROVAL, 'rer-standing-approvals-read+jwt', { manager: asked.actor, approval: asked.id, decision: asked.decision })).status, 401)

  // A letter for a day waits no longer than that day, and what has become true meanwhile stands beside it without ending the request.
  const beside = (id: string, value: string) => r.db.prepare('INSERT INTO test_records(id,value) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').bind(id, value).run()
  const ends = new Date(r.c.now + 600_000).toISOString(), says = 'The day this letter names\n has begun.'
  await beside('ends:dated', ends)
  const dated = await held('dated', { to: 'ada@example.invalid' })
  assert.deepEqual([dated.expires_at, (await privateRead(dated)).body.act_by <= ends], [ends, true])
  await beside('beside:dated', says)
  const shown = (await privateRead(dated)).body.press, page = await (await r.fetch('/agents/approvals/' + dated.id, { headers: { cookie: r.c.person.cookie } })).text()
  assert.ok(shown.notices.includes('The day this letter names has begun.') && page.includes('The day this letter names has begun.'))
  assert.deepEqual(await held('dated', { to: 'ada@example.invalid' }), dated)
  assert.equal((await decide(dated.id, 'reject')).body.approval.state, 'rejected')
  await beside('ends:over', new Date(r.c.now).toISOString())
  assert.equal(JSON.parse((await letter('over', { version: '2025-11-25' })).content[0].text).code, 'too_late_to_ask')
  // Activity says when it was asked and when it was answered.
  assert.match(await (await r.fetch('/agents', { headers: { cookie: r.c.person.cookie } })).text(), /Declined · asked <time[^>]*>[^<]*<\/time>, answered <time/)

  // A later policy is followed: one that asks each time makes the yes for this one only, one that blocks ends the request.
  assert.equal((await r.adopt(external({ do: 'approval', approver: ['role:owner'], wait: 'PT1H' }))).status, 200)
  const once = (await read(asked)).body
  assert.deepEqual([once.state, once.standing, once.decided_under.revision], ['pending', false, r.c.revision])
  assert.equal((await read(asked, SHOWN)).status, 404)
  // What a tool lists is what the owner reads there, whole.
  const listed = (await r.tool('replies.legacy', { chat: 'chat', customer: 'Ada (20261224-07)', body: 'Your order (20261224-07) is ready.', idempotency_key: 'listed' })).result._meta['com.runeditrun/business-request'].arguments
  const { subject, lines, more } = (await privateRead(listed)).body.ask
  assert.deepEqual([subject, lines, more], ['Ada (20261224-07)', ['Widget chat: Ada (20261224-07) (chat)', 'Channel: website', 'Your order (20261224-07) is ready.'], undefined])
  assert.equal((await r.adopt(external({ do: 'blocked' }))).status, 200)
  assert.equal((await read(asked)).body.state, 'ended')
  // Somebody else has to answer: nothing for this owner's Today.
  await r.db.batch(["INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('colleague','colleague@example.com','Colleague','member','active',1)",
   "INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES('colleague@example.com','colleague',0,'active','another','member')"].map(sql => r.db.prepare(sql)))
  assert.equal((await r.adopt(external({ do: 'approval', approver: ['person:another'], wait: 'PT1H' }))).status, 200)
  assert.equal((await letter('theirs'))._meta?.['com.runeditrun/business-request'], undefined)
  assert.equal((await r.adopt(allow)).status, 200)

  // A record the agent asks to read reaches the owner in the same way.
  await r.db.prepare("INSERT INTO test_records(id,value,version,exposure) VALUES('file','ok',1,'')").run()
  assert.equal((await r.adopt({ ...allow, rules: [{ id: 'all', class: '*', do: 'approval', approver: ['role:owner'], wait: 'PT1H' }] })).status, 200)
  const { data } = (await r.mcp('resources/read', { uri: 'synthetic://record/file' }) as any).error, record = data.business_request.arguments
  assert.deepEqual([record.id, record.tool, data.business_request], [data.approval.id, 'resources/read', data._meta['com.runeditrun/business-request']])
  // The owner reads the kind of record by its declared name.
  const [kind] = (await r.mcp('resources/templates/list') as any).result.resourceTemplates, waits = (await read(record)).body
  assert.deepEqual([waits.state, waits.ask.title], ['pending', kind.name])
  assert.equal((await r.adopt(allow)).status, 200)

  // Limits and a review on `*` name no customer sends: the first one is still held, and a lasting yes is still on offer.
  for (const rules of [[{ id: 'all', class: '*', do: 'review' }], [...allow.rules, { id: 'inside', class: '*', counterparty: 'internal', do: 'blocked' }]]) {
   assert.equal((await r.adopt({ ...allow, reviewers: ['sponsor'], rules })).status, 200)
   const silent = await held('silent-' + rules.length)
   assert.deepEqual([(await read(silent)).body.state, (await read(silent)).body.standing], ['pending', true])
  }
  assert.equal((await r.adopt(allow)).status, 200)

  // Answered here, it is over there. The lasting yes is listed in the tool's words until it is taken back, and then the next one waits again.
  assert.deepEqual((await kinds()).body.standing, [])
  const [no, yes] = [await held('no'), await held('yes')]
  await decide(no.id, 'reject')
  assert.equal((await decide(yes.id, 'approve', { yes: 'standing' })).body.approval.state, 'executed')
  assert.deepEqual([(await read(no)).body.state, (await read(yes)).body.state, 'ask' in (await read(yes)).body], ['rejected', 'executed', false])
  const [stands, ...others] = (await kinds()).body.standing
  assert.deepEqual([stands.surface, stands.words, stands.classes, stands.granted_by_approval, stands.in_force, others], [FIRST, open.body.ask.allows, ['external'], yes.id, true, []])
  assert.deepEqual(Object.keys((await kinds({} as never)).body.standing[0]).sort(), ['granted_at', 'granted_by_approval', 'id', 'in_force', 'surface'])
  assert.equal((await kinds(SHOWN, { owner: 'another' })).status, 404)
  assert.ok(!(await letter('unasked')).isError)
  // Where a rule names these sends, taking the yes back would change nothing, so it is not offered.
  assert.equal((await r.adopt(external({ do: 'autonomous' }))).status, 200)
  assert.deepEqual((await kinds()).body.standing, [])
  assert.equal((await r.adopt(allow)).status, 200)
  await r.person(`/agents/api/standing/${stands.id}/take-back`, {})
  assert.deepEqual((await kinds()).body.standing, [])
  const again = await held('again')
  assert.equal((await read(again)).body.state, 'pending')

  // The tool refuses for now and the yes is given back: Today still shows the request as a waiting one.
  await r.db.prepare("INSERT INTO test_records(id,value,version) VALUES('fault:classify',?,1)").bind(JSON.stringify({ code: 'outside_sending_hours', message: 'Letters go from nine.', again_from: null })).run()
  assert.equal((await decide(again.id, 'approve', { yes: 'standing' })).status, 409)
  const back = (await read(again)).body
  assert.deepEqual([back.state, back.standing, back.ask], ['pending', false, probe.body.ask])
  await r.db.prepare("DELETE FROM test_records WHERE id='fault:classify'").run()
  assert.equal((await read(again)).body.standing, true)

  // A daily limit that is used up leaves a yes for this one only, as the send would: no lasting yes is offered that it would refuse.
  const limited = [{ id: 'few', class: '*', seed: 'synthetic', do: 'autonomous', max_per_day: 3 }, { id: 'rest', class: '*', do: 'approval', approver: ['role:owner'], wait: 'PT1H' }]
  assert.equal((await r.adopt({ ...allow, rules: limited })).status, 200)
  const next = await held('next')
  assert.equal((await read(next)).body.standing, true)
  assert.equal((await decide(again.id, 'approve')).body.approval.state, 'executed')
  assert.deepEqual([(await read(next)).body.state, (await read(next)).body.standing], ['pending', false])
  assert.equal((await r.adopt(allow, { paused: true })).status, 200)
  assert.equal((await read(next)).status, 404)
  await checkTodayAnswers(r, privateRead)
 } finally { await r.close() }
}
