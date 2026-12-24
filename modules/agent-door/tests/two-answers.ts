import assert from 'node:assert/strict'
import { heldPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

const COLLEAGUE = 'synthetic-colleague@example.com'

/** Two people have to answer, and one answer lands while the other is being weighed. Neither is lost, and the work runs once. */
export async function checkTwoAnswers() {
 const r = await runtime({ paired: false, personProof: true })
 try {
  await r.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('colleague',?,'Colleague','admin','active',1)").bind(COLLEAGUE).run()
  const owner = r.c.person.cookie = await r.signIn(r.c.person.email), colleague = await r.signIn(COLLEAGUE), only = heldPolicy()
  const document = { ...only, rules: [{ ...only.rules[0], approver: ['sponsor', 'role:editor'] }] }
  const saved = await r.fetch('/agents/api/policy', { method: 'PUT', headers: { cookie: owner, origin: r.c.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document }) })
  assert.equal(saved.status, 200, await saved.text())
  const held = async (id: string) => (await r.tool('records.write', { id, value: 'ok', idempotency_key: id }, { token: r.localToken })).result._meta['com.runeditrun/approval'].id as string
  const view = async (id: string) => (await r.person('/agents/api/approvals/' + id)).body.approval
  const answer = async (id: string, action: string, cookie: string, extra = {}) => {
   const { revision, summary_sha256 } = await view(id)
   return r.person(`/agents/api/approvals/${id}/${action}`, { revision, summary_sha256 }, { cookie, ...extra })
  }
  const together = async (id: string, theirs: string) => (await Promise.all([answer(id, 'approve', owner, { 'x-test-after-answer': id }), answer(id, theirs, colleague)]))[0]
  const ran = async (id: string) => r.db.prepare('SELECT version FROM test_records WHERE id=?').bind(id).first('version')

  const yes = await held('both-yes')
  assert.equal((await together(yes, 'approve')).status, 200)
  const both = await view(yes)
  assert.deepEqual([both.state, both.approvals.map((mark: { ref: string }) => mark.ref)], ['executed', ['role:editor', 'sponsor']])
  assert.equal(await ran('both-yes'), 1)
  // A No that lands first ends the request, and the yes behind it carries nothing out.
  const no = await held('one-no')
  assert.equal((await together(no, 'reject')).body.approval.state, 'rejected')
  assert.equal(await ran('one-no'), null)
  // The last editor leaves: nobody can answer any more, so the request ends, and the agent and the page say why.
  const stuck = await held('no-editor')
  assert.equal((await view(stuck)).state, 'pending')
  await r.db.prepare("UPDATE oa_operators SET status='inactive' WHERE id='colleague'").run()
  const told = JSON.parse((await r.tool('records.write', { id: 'no-editor', value: 'ok', idempotency_key: 'no-editor' }, { token: r.localToken })).result.content[0].text)
  assert.equal(told.code, 'no_approver', JSON.stringify(told))
  assert.deepEqual([(await view(stuck)).state, await ran('no-editor')], ['refused', null])
  assert.equal(await r.db.prepare("SELECT count(*) AS n FROM agent_door_events WHERE instr(event,'approval.decided')>0 AND instr(event,'no_approver')>0").first('n'), 1)
 } finally { await r.close() }
}
