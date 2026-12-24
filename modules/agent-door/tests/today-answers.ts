import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import type { runtime } from './runtime.mjs'

/** Only the signed owner sees the full reply. When a warning changes the old answer no longer applies,
 * even if the warning later goes away. The manager learns the owner's No note. */
export async function checkTodayAnswers(r: Awaited<ReturnType<typeof runtime>>, privateRead: (c: any) => Promise<{ body: any }>) {
 const ask = { ...autonomousPolicy(), rules: [{ id: 'all', class: '*', do: 'approval', approver: ['role:owner'], wait: 'PT1H' }] }
 assert.equal((await r.adopt(ask)).status, 200)
 const inputs = { chat: 'today', customer: 'test@example.invalid', body: 'First\n' + 'All the words. '.repeat(2200) + '\nLast', idempotency_key: 'today' }
 const reply = () => r.tool('replies.send', inputs)
 const held = (await reply()).result._meta['com.runeditrun/business-request'].arguments
 const sign = async (c: any, read: any, answer: string, extra = {}) => {
  // The decision lock also runs on the database's own clock, which a slow machine moves on from the fixed one.
  await r.setNow(Date.now())
  const { business, owner, native_owner, tool, rule, summary_sha256, effect } = c, iat = Math.floor(r.c.now / 1000)
  return r.sign('rer-native-approval-press+jwt', { v: 1, iss: r.c.signer.issuer, aud: r.c.origin, sub: c.installation,
   business, manager: c.actor, owner, approval: c.id, decision: c.decision, iat, exp: iat + 60, jti: crypto.randomUUID(),
   native_owner, tool, rule, summary_sha256, effect, standing: read.standing, version: read.press.version, answer, ...extra })
 }
 const post = async (signed: string) => (await r.post('/api/rer/native-approval-press', { signed })).json() as Promise<any>
 const before = (await privateRead(held)).body
 assert.deepEqual([before.press.preview.to, before.press.preview.text], [[inputs.customer], inputs.body])
 const old = await sign(held, before, 'yes'), warning = 'The ticket has been reassigned.'
 await r.db.prepare("INSERT INTO test_records(id,value) VALUES('notice:today',?)").bind(warning).run()
 const after = (await privateRead(held)).body
 assert.ok(after.press.notices.includes(warning) && !JSON.stringify(await reply()).includes(warning))
 assert.equal((await post(old)).status, 'changed')
 await r.db.prepare("DELETE FROM test_records WHERE id='notice:today'").run()
 assert.equal((await post(old)).status, 'blocked')
 const note = 'Please check with the new team.'
 assert.equal((await post(await sign(held, before, 'no', { note }))).status, 'rejected')
 assert.ok(JSON.stringify(await reply()).includes(note))
 assert.equal(await r.db.prepare("SELECT 1 FROM test_sent WHERE id='today'").first(), null)

 // An approved read whose answer no record can hold closes and says so, to the owner and to the agent.
 const large = 'large'.padEnd(1_900_000, '-')
 await r.db.prepare("INSERT INTO test_records(id,value) VALUES(?,'large')").bind(large).run()
 const find = async (requestState?: string) => (await r.mcp('tools/call', { name: 'synthetic.pages.find', arguments: { q: 'large' }, ...requestState ? { requestState } : {} }) as any).result
 const asked = await find(), { id } = asked._meta['com.runeditrun/approval'], page = '/agents/api/approvals/' + id
 const { revision, summary_sha256 } = (await r.person(page)).body.approval
 const read = await r.person(page + '/approve', { revision, summary_sha256 })
 assert.deepEqual([read.status, read.body.approval.state, read.body.approval.code], [200, 'refused', 'answer_too_large'], JSON.stringify(read.body))
 const told = JSON.parse((await find(asked.requestState)).content[0].text)
 assert.deepEqual([told.code, told.message.includes('too large to keep')], ['answer_too_large', true], JSON.stringify(told))
 await r.db.prepare('DELETE FROM test_records WHERE id=?').bind(large).run()

 assert.equal((await r.adopt(autonomousPolicy())).status, 200)
 const letter = (await r.tool('letters.send', { id: 'lasting', to: inputs.customer, body: 'Hello', idempotency_key: 'lasting' })).result._meta['com.runeditrun/business-request'].arguments
 const first = (await privateRead(letter)).body
 assert.ok(first.press.allows && first.standing)
 const signed = await sign(letter, first, 'yes')
 const answers = await Promise.all([post(signed), post(signed)])
 assert.equal(answers.filter(item => item.status === 'executed' && item.standing).length, 1)
 assert.equal((await post(signed)).status, 'already_executed')
 assert.equal(await r.db.prepare("SELECT count(*) AS n FROM test_sent WHERE id='lasting'").first('n'), 1)
}
