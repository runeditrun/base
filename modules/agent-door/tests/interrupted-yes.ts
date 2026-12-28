import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

/** The app dies in the middle of a yes. What never began waits for the owner again, what was done is told as done, what only the tool can
 * know is not guessed, and nothing runs twice. Its store refuses that run's next writes, so that nothing after them reaches the record. */
export async function checkInterruptedYes() {
 const r = await runtime({ pages: true })
 try {
  assert.equal((await r.adopt({ ...autonomousPolicy(), rules: [{ id: 'all', class: '*', do: 'approval', approver: ['role:owner'], wait: 'P1D' }] })).status, 200)
  const reply = async (tool: string, chat: string) => {
   const { result } = await r.tool(tool, { chat, customer: 'Ada', body: 'It arrives today.', idempotency_key: chat })
   return { code: result.isError ? result._meta['com.runeditrun/error'].code as string : result.structuredContent ? 'done' : 'waits', id: result._meta?.['com.runeditrun/approval']?.id as string }
  }
  const view = async (id: string) => (await r.person('/agents/api/approvals/' + id)).body.approval
  const approve = async (id: string) => {
   const { revision, summary_sha256 } = await view(id)
   return r.post(`/agents/api/approvals/${id}/approve`, { revision, summary_sha256 }, { cookie: r.c.person.cookie })
  }
  const start = 'INSERT ON agent_door_usage', effect = 'INSERT ON test_sent', outcome = 'UPDATE OF result ON agent_door_approvals'
  const cases = [['replies.send', 'never-began', [start, outcome]], ['replies.send', 'began', [effect, outcome]], ['replies.send', 'saved', [outcome]], ['replies.legacy', 'unknown', [effect, outcome]]] as const
  const ids: Record<string, string> = {}
  for (const [tool, chat] of cases) ids[chat] = (await reply(tool, chat)).id
  for (const [, chat, writes] of cases) {
   for (const [index, write] of writes.entries()) await r.db.prepare(`CREATE TRIGGER test_dead_${index} BEFORE ${write} BEGIN SELECT RAISE(ABORT,'dead'); END`).run()
   assert.equal((await approve(ids[chat]!)).status, 500, chat)
   for (const index of writes.keys()) await r.db.prepare(`DROP TRIGGER test_dead_${index}`).run()
  }
  const codes = () => Promise.all(cases.map(async ([tool, chat]) => (await reply(tool, chat)).code))
  assert.deepEqual(await codes(), Array(4).fill('approval_executing'))
  await r.setNow(r.c.now + 61_000)
  assert.deepEqual(await codes(), ['waits', 'waits', 'done', 'approval_uncertain'])
  const page = await (await r.fetch('/agents/approvals/' + ids['never-began'], { headers: { cookie: r.c.person.cookie } })).text()
  assert.ok(page.includes('data-approval-returned') && page.includes('data-approval-action="approve"'))
  // Two yeses at once to each: one that waits runs once, and the others stay as they are.
  for (const [, chat] of cases) for (const answer of await Promise.all([approve(ids[chat]!), approve(ids[chat]!)])) await answer.body?.cancel()
  assert.deepEqual(await codes(), ['done', 'done', 'done', 'approval_uncertain'])
  assert.deepEqual((await r.db.prepare('SELECT id FROM test_sent ORDER BY id').all()).results.map((row: any) => row.id), ['began', 'never-began', 'saved'])
 } finally { await r.close() }
}
