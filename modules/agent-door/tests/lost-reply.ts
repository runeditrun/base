import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

/** A letter whose reply was lost may have gone: it stays counted in the day's limit, and the same call finds it again. */
export async function checkLostReply() {
 const r = await runtime({ pages: true })
 try {
  const limited = (rule: object) => ({ ...autonomousPolicy(), reviewers: ['role:owner'], rules: [{ id: 'all', class: '*', do: 'autonomous' }, { id: 'over', class: 'external', do: 'blocked' }, { id: 'letters', class: 'external', seed: 'synthetic', max_per_day: 1, ...rule }] })
  const letter = async (id: string, body = 'Hello from us.', options = {}) => {
   const { result } = await r.tool('letters.send', { id, to: 'Ada Example', body, idempotency_key: id }, options)
   return { result, code: result.isError ? result._meta['com.runeditrun/error'].code : 'done' }
  }
  const code = async (...input: Parameters<typeof letter>) => (await letter(...input)).code
  const lose = (uncertain: boolean) => r.db.prepare("INSERT INTO test_records(id,value,version) VALUES('fault:sent',?,1)").bind(JSON.stringify({ code: 'reply_lost', message: 'The post did not confirm.', again_from: null, uncertain })).run()
  const found = () => r.db.prepare("DELETE FROM test_records WHERE id='fault:sent'").run()
  const counts = async (id: string) => [(await r.db.prepare('SELECT count(*) AS n FROM test_sent WHERE id=?').bind(id).first('n')), (await r.db.prepare('SELECT count(*) AS n FROM agent_door_usage').first('n'))]

  assert.equal((await r.adopt(limited({ do: 'autonomous' }))).status, 200)
  await lose(true)
  assert.deepEqual([await code('lost'), await code('lost')], ['reply_lost', 'reply_lost'])
  await found()
  assert.deepEqual([await code('beside'), await code('lost', 'Other words')], ['policy_blocked', 'idempotency_conflict'])
  // Two repeats at once: one finds the letter, the other waits for it or reads its answer. Neither sends or counts it again.
  const repeats = await Promise.all([code('lost'), code('lost')])
  assert.ok(repeats.includes('done') && repeats.every(item => ['done', 'call_in_progress', 'decision_busy'].includes(item)), String(repeats))
  assert.equal(await code('lost'), 'done')
  assert.deepEqual(await counts('lost'), [1, 1])
  assert.equal((await r.person('/agents/api/audit')).body.differs_from_policy, 0)

  // The owner's yes to such a letter is used: the request says that it may have gone, in the tool's words, and is not asked again.
  assert.equal((await r.adopt(limited({ do: 'approval', approver: ['role:owner'], wait: 'P1D', max_per_day: 3 }))).status, 200)
  const id = (await letter('asked')).result._meta['com.runeditrun/approval'].id, path = '/agents/api/approvals/' + id
  const { revision, summary_sha256 } = (await r.person(path)).body.approval
  await lose(true)
  const { state, message } = (await r.person(path + '/approve', { revision, summary_sha256 })).body.approval
  await found()
  assert.deepEqual([state, message], ['uncertain', 'The post did not confirm.'])
  assert.deepEqual([await code('asked'), ...await counts('asked')], ['approval_uncertain', 1, 2])
  assert.match(await (await r.fetch('/agents/approvals/' + id, { headers: { cookie: r.c.person.cookie } })).text(), /may have taken effect/)

  // A refusal that says nothing of the kind did nothing: it is not counted, and its key is free.
  assert.equal((await r.adopt(limited({ do: 'autonomous', max_per_day: 3 }))).status, 200)
  await lose(false)
  assert.equal(await code('refused'), 'reply_lost')
  await found()
  assert.equal((await counts('refused'))[1], 2)
  assert.equal(await code('refused', 'Other words'), 'done')
 } finally { await r.close() }
}
