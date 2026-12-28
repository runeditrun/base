import assert from 'node:assert/strict'
import { heldPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'
import { checkMoneyPages } from './money-pages.ts'
import { checkOwnerDecisions } from './owner-decisions.ts'
import { checkTwoAnswers } from './two-answers.ts'
import { checkInterruptedYes } from './interrupted-yes.ts'
import { checkLostReply } from './lost-reply.ts'
import { checkTakenBack } from './taken-back.ts'
import { checkStandingYes } from './standing-yes.ts'
import { checkBusinessToday } from './business-today.ts'
import { checkImportWords } from './import-words.ts'

// Exercise the bundled Worker as a named reviewer who has no audit access.
// Only the filler rows and tombstones are fabricated. The work and decisions use public doors.
export async function checkQueuePages() {
 await checkMoneyPages()
 await checkOwnerDecisions()
 await checkTwoAnswers()
 await checkLostReply()
 await checkInterruptedYes()
 await checkTakenBack()
 for (const paired of [true, false]) await checkStandingYes(paired)
 await checkBusinessToday()
 await checkImportWords()
 const r = await runtime({ companyPolicy: true })
 try {
  const email = 'synthetic-reviewer@example.com'
  await r.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('reviewer',?,'Reviewer','member','active',1)").bind(email).run()
  await r.db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,'reviewer',0,'active','elected','member')").bind(email).run()
  const cookie = await r.signIn(email)
  const read = (path: string) => r.fetch(path, { headers: { cookie } })
  const post = (path: string, body = {}) => r.person(path, body, { cookie })
  const policy = heldPolicy()
  policy.rules[0].approver = policy.reviewers = ['person:elected']
  assert.equal((await r.adopt(policy)).status, 200)

  const exp = Math.floor(r.c.now / 1000) + 60
  const shortToken = await r.token({ exp })
  let newerId = ''
  const open = async (id: string, token?: string) => {
   const write = await r.tool('records.write', { id, value: 'synthetic', idempotency_key: 'write-' + id }, { token })
   const erase = await r.tool('records.erase', { id, idempotency_key: 'erase-' + id }, { token })
   return { reviews: write.result._meta['com.runeditrun/review'].id, approvals: erase.result._meta['com.runeditrun/approval'].id }
  }
  const older = await open('older')
  const grant = await open('grant'), changed = await open('policy'), revoked = await open('revoked')
  const expected = [revoked, changed, grant, older]
  const queues = ['approvals', 'reviews'] as const
  for (const queue of queues) {
   const erased = JSON.stringify({ tool: 'synthetic.records.write', tombstone: { erasure_id: 'synthetic' } })
   await r.db.prepare(`INSERT INTO agent_door_${queue}(id,state,saved) VALUES('erased',?,?)`)
    .bind(queue === 'approvals' ? 'held' : 'executed', erased).run()
   const refs = queue === 'approvals' ? 'approvers' : 'reviewers'
   await r.db.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<400)
    INSERT INTO agent_door_${queue}(id,state,saved)
    SELECT 'private-'||n,state,json_set(saved,'$.${refs}',json_array('person:other-'||n),'$.summary.target.id','private-record','$.principal.agent.id','agent-'||n)
    FROM agent_door_${queue},seq WHERE id=?`).bind(older[queue]).run()
  }
  const dashboard = async (path: string) => {
   const response = await read(path)
   assert.equal(response.status, 200)
   const html = await response.text()
   assert.doesNotMatch(html, /private-|Nothing is waiting for you/)
   return html
  }
  const follow = (html: string, label: string) => {
   const href = new RegExp(`href="(/agents[^"]*)">${label}</a>`).exec(html)?.[1]
   assert.ok(href, label)
   return dashboard(href.replaceAll('&amp;', '&'))
  }
  let page = await dashboard('/agents')
  assert.doesNotMatch(page, /data-(approval|review)-id=/)
  const paths = { approvals: '/agents/api/approvals', reviews: '/agents/api/reviews' }
  // Two invisible windows before the four original rows and the role-only tombstone.
  for (const position of [206, 6]) {
   for (const queue of queues) {
    const response = await read(paths[queue])
    assert.deepEqual(await response.json(), { [queue]: [] })
    paths[queue] = `/agents/api/${queue}?after=${position}`
    assert.equal(response.headers.get('link'), `<${paths[queue]}>; rel="next"`)
    const unsigned = await r.fetch(paths[queue])
    assert.equal(unsigned.status, 401)
    assert.deepEqual(await unsigned.json(), { code: 'unauthenticated' })
    page = await follow(page, 'Older ' + queue)
   }
   if (position === 206) newerId = (await open('newer', shortToken)).approvals
  }
  for (const queue of queues) {
   const api = '/agents/api/' + queue
   const last = await read(paths[queue])
   assert.equal(last.headers.get('link'), null)
   const body = await last.json()
   assert.deepEqual(Object.keys(body), [queue])
   assert.deepEqual(body[queue].map((item: { id: string }) => item.id), expected.map(item => item[queue]))
   const owner = (await r.person(paths[queue])).body[queue]
   assert.equal(owner[0].id, 'erased')
   if (queue === 'approvals') assert.equal(owner[0].code, 'subject_erased')
   else assert.equal(owner[0].tombstone.erasure_id, 'synthetic')
   for (const bad of ['', '01', '-1', '1.5', '9007199254740992', '2&after=3']) {
    const refused = await read(api + '?after=' + bad)
    assert.equal(refused.status, 400)
    assert.deepEqual(await refused.json(), { code: 'invalid_arguments' })
   }
  }
  assert.ok(page.includes(`data-approval-id="${older.approvals}"`))
  assert.ok(page.includes(`data-review-id="${older.reviews}"`))
  assert.doesNotMatch(page, />Older (approvals|reviews)</)
  const reset = await follow(page, 'Newest approvals')
  assert.ok(reset.includes(`data-review-id="${older.reviews}"`))
  const invalid = await read('/agents?reviewsAfter=0')
  assert.equal(invalid.status, 400)
  await invalid.body?.cancel()
  assert.equal((await r.person('/agents/api/approvals/private-1', undefined, { cookie })).status, 403)
  assert.equal((await post('/agents/api/reviews/private-1/reviewed')).status, 403)

  const held = async (id: string) => {
   const path = '/agents/api/approvals/' + id
   const { approval } = await (await read(path)).json()
   const choice = { revision: approval.revision, summary_sha256: approval.summary_sha256 }
   return { path, choice, decide: async () => (await post(path + '/approve', choice)).body.approval }
  }
  const { path, choice, decide } = await held(older.approvals)
  const detail = await (await read('/agents/approvals/' + older.approvals)).text()
  assert.ok(detail.includes(`action="${path}/approve"`) && detail.includes(choice.summary_sha256))
  assert.equal((await r.person(path + '/approve', choice)).status, 403, 'the sponsor can read but cannot decide')
  assert.equal((await post(path + '/approve', { ...choice, revision: 0 })).status, 409)
  assert.equal((await post(path + '/approve', { ...choice, summary_sha256: 'wrong' })).status, 409)
  // An editor who does not decide learns who does and nothing of what it says. Somebody without a role does not learn that it exists.
  const others = ['admin', 'member'].map(role => ({ id: 'other-' + role, role, email: `other-${role}@example.com` }))
  for (const { id, role, email } of others) {
   await r.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,?,'active',1)").bind(id, email, id, role).run()
   await r.db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,?,0,'active',?,?)").bind(email, id, 'business-' + id, role).run()
  }
  const [editor, colleague] = await Promise.all(others.map(async ({ email }) => {
   const session = await r.signIn(email)
   return Promise.all(['/agents/approvals/' + older.approvals, '/agents'].map(async path => (await r.fetch(path, { headers: { cookie: session } })).text()))
  }))
  assert.ok(editor[0].includes('data-approval-elsewhere') && editor[0].includes('Reviewer') && !editor[0].includes('ID older') && !editor[0].includes('<form'))
  assert.ok(editor[1].includes('data-approvals-elsewhere'))
  for (const html of colleague) assert.doesNotMatch(html.replace(/<script[\s\S]*?<\/script>/g, ''), /elsewhere|Reviewer|\/agents\/approvals\//)
  // An Open from the Business lands only on a request that waits for the person it signs in.
  const waits = async (approval: string, person = 'reviewer') => (await r.fetch('/__waits', { method: 'POST', body: JSON.stringify({ approval, person }) })).json()
  const sponsor = await r.db.prepare('SELECT claim_id FROM oa_bootstrap WHERE singleton=1').first<string>('claim_id')
  assert.equal(await waits(older.approvals), true)
  for (const [approval, person] of [[older.approvals, sponsor!], [older.approvals, 'nobody'], ['private-1'], ['erased'], [crypto.randomUUID()]] as const) assert.equal(await waits(approval, person), false, approval)
  await r.setNow(exp * 1000)
  assert.equal((await r.mcp('tools/list', {}, { token: shortToken })).status, 401)
  assert.equal((await (await held(newerId)).decide()).state, 'executed', 'the request outlives the bearer that asked')
  assert.equal((await decide()).state, 'executed')
  assert.equal((await decide()).approvals.length, 1)
  assert.equal(await waits(older.approvals), false, 'answered')
  assert.equal(await r.db.prepare("SELECT id FROM test_records WHERE id='older'").first(), null)
  const mark = await post('/agents/api/reviews/' + older.reviews + '/reviewed')
  assert.equal(mark.body.review.state, 'reviewed')

  // Keep the exact choices across changes in authority. None may erase its record.
  const narrowed = await held(grant.approvals), policyChange = await held(changed.approvals), removed = await held(revoked.approvals)
  await r.db.prepare('INSERT INTO test_grants VALUES(?,?)').bind(r.c.agentId, JSON.stringify(['records:read'])).run()
  assert.equal((await narrowed.decide()).code, 'insufficient_scope')
  await r.db.prepare('DELETE FROM test_grants WHERE agent=?').bind(r.c.agentId).run()
  const deny = { decision: 'deny', rule: 'native-denial', revision: '2' }
  await r.db.prepare('INSERT INTO test_company_policy VALUES(?,?)').bind('synthetic.records.erase', JSON.stringify(deny)).run()
  assert.equal((await policyChange.decide()).code, 'company_policy_denied')
  await r.db.prepare("DELETE FROM test_company_policy WHERE tool='synthetic.records.erase'").run()
  assert.equal((await r.person('/agents/api/agents/' + r.c.agentId + '/revoke', {})).status, 200)
  assert.deepEqual([(await removed.decide()).state, (await removed.decide()).code], ['refused', 'agent_revoked'])
  const remaining = await r.db.prepare('SELECT id FROM test_records ORDER BY id').all<{ id: string }>()
  assert.deepEqual(remaining.results.map(row => row.id), ['grant', 'policy', 'revoked'])

  // Stop must cut off the same cursors even if the membership mapping survives.
  await r.setBusinessStopped('true')
  for (const queue of queues) assert.deepEqual(await (await read(paths[queue])).json(), { [queue]: [] })
  assert.equal((await post(path + '/approve', choice)).status, 403)
 } finally { await r.close() }
}
