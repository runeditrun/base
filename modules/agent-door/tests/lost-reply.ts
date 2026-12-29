import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import { answerFor } from '../answers.ts'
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
  const closed = await (await r.fetch('/agents/approvals/' + id, { headers: { cookie: r.c.person.cookie } })).text()
  assert.ok(closed.includes('data-approval-state="uncertain"') && closed.includes(message) && !closed.includes('data-approval-action='))

  // A refusal that says nothing of the kind did nothing: it is not counted, and its key is free.
  assert.equal((await r.adopt(limited({ do: 'autonomous', max_per_day: 3 }))).status, 200)
  await lose(false)
  assert.equal(await code('refused'), 'reply_lost')
  await found()
  assert.equal((await counts('refused'))[1], 2)
  assert.equal(await code('refused', 'Other words'), 'done')

  // Where the tool only says so in its details, nothing promises that a repeat looks first: the key answers the same and runs nothing.
  assert.equal((await r.adopt(limited({ do: 'autonomous', max_per_day: 50 }))).status, 200)
  const fault = (step: string, value: object) => r.db.prepare('INSERT INTO test_records(id,value,version) VALUES(?,?,1)').bind('fault:' + step, JSON.stringify(value)).run()
  const said = async (id: string) => {
   const answer = await r.tool('letters.send', { id, to: 'Ada Example', body: 'Hello from us.', idempotency_key: id }) as any, body = answer.error?.data ?? answer.result._meta['com.runeditrun/error']
   return [body?.code ?? (answer.result.isError === false && answer.result.structuredContent ? 'done' : 'waits'), body?.uncertain ?? body?.started]
  }
  const sent = async (id: string) => (await counts(id))[0]
  await fault('sent', { code: 'reply_lost', message: 'The post did not confirm.', unclear: true })
  assert.deepEqual(await said('closed'), ['reply_lost', true])
  await found()
  assert.deepEqual([await said('closed'), await sent('closed')], [['reply_lost', true], 1])
  // A crash after the letter left, and a door that cannot write its own record of a letter that left.
  await fault('sent', { message: 'Synthetic crash.' })
  assert.deepEqual(await said('crashed'), ['execution_failed', true])
  await found()
  assert.deepEqual([await said('crashed'), await sent('crashed')], [['execution_failed', true], 1])
  const broken = async <T>(write: string, work: () => Promise<T>) => {
   await r.db.prepare(`CREATE TRIGGER test_dead BEFORE ${write} BEGIN SELECT RAISE(ABORT,'dead'); END`).run()
   try { return await work() } finally { await r.db.prepare('DROP TRIGGER test_dead').run() }
  }
  assert.deepEqual(await broken('UPDATE OF outcome ON agent_door_calls', () => said('unsaved')), ['execution_failed', true])
  assert.deepEqual([await said('unsaved'), await sent('unsaved')], [['call_in_progress', true], 1])
  // Nothing had begun: the answer says so, and the same call then does the work once.
  assert.deepEqual(await broken('INSERT ON agent_door_usage', () => said('before')), ['execution_failed', false])
  assert.deepEqual([await said('before'), await sent('before')], [['done', undefined], 1])
  // An app's own words for a call that stopped are for one that had begun.
  const own = { execution_failed: { message: 'It may have gone.', next: 'Look.' } }
  assert.deepEqual([{}, { started: false }, { read_only: true }].map(fields => answerFor('execution_failed', fields, own) === own.execution_failed), [true, false, false])
  // A request that was written before the door failed waits, once, and is no failure.
  assert.equal((await r.adopt(limited({ do: 'approval', approver: ['role:owner'], wait: 'P1D', max_per_day: 50 }))).status, 200)
  assert.equal((await broken('INSERT ON agent_door_events', () => said('waits')))[0], 'waits')
  assert.equal((await said('waits'))[0], 'waits')
  assert.equal(await r.db.prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE json_extract(saved,'$.key')='waits'").first('n'), 1)
  // The tool's word closes a request as unclear too, and its key answers that from then on.
  const asked = (await letter('unclear-yes')).result._meta['com.runeditrun/approval'].id, view = (await r.person('/agents/api/approvals/' + asked)).body.approval
  await fault('sent', { code: 'reply_lost', message: 'The post did not confirm.', unclear: true })
  const ended = (await r.person(`/agents/api/approvals/${asked}/approve`, { revision: view.revision, summary_sha256: view.summary_sha256 })).body.approval
  await found()
  assert.deepEqual([ended.state, await said('unclear-yes'), await sent('unclear-yes')], ['uncertain', ['approval_uncertain', true], 1])
 } finally { await r.close() }
}
