import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import { errorCode } from '../conformance/protocol.mjs'
import { runtime } from './runtime.mjs'

/** A caller learns what was wrong with its arguments from the first answer, and no value it sent comes back. */
export async function proveArgumentAnswers() {
  const r = await runtime({ pages: true })
  try {
    const copy = { headline: 'Open', offer: { href: 'https://example.com/a', label: 'Book' } }
    const save = async args => (await r.tool('pages.save', { id: 'one', copy, idempotency_key: 'one', ...args })).result
    const saved = () => r.db.prepare('SELECT count(*) n FROM test_records').first('n')
    const refused = async (args, ...fields) => {
      const result = await save(args), answer = JSON.parse(result.content[0].text)
      assert.equal(answer.code, 'invalid_arguments')
      assert.deepEqual(answer.problems.map(problem => `${problem.reason} ${problem.field}`), fields)
      for (const field of fields) assert.ok(answer.message.includes(field.split(' ')[1]))
      assert.ok(!JSON.stringify(result).includes('private'))
    }
    assert.equal((await r.adopt()).status, 200)
    await refused({ copy: { ...copy, offer: { href: 'private words', label: 'Book' } } }, 'invalid copy.offer.href')
    await refused({ copy: { offer: { href: copy.offer.href, label: 7 } }, note: '' }, 'missing copy.headline', 'invalid copy.offer.label', 'invalid note')
    // The kind names one form. Without it, no form is guessed.
    await refused({ contact: { kind: 'email' } }, 'invalid contact', 'missing contact.address')
    await refused({ contact: { value: 'private' } }, 'invalid contact')

    // A read answers, and says in the structured result which argument it left out.
    const listed = (await r.mcp('tools/list')).result.tools.find(tool => tool.name === 'synthetic.pages.find')
    const found = (await r.tool('pages.find', { query: 'x', 'private words': 'private' })).result
    assert.equal(found.isError, false)
    assert.ok(Object.keys(found.structuredContent).every(key => Object.hasOwn(listed.outputSchema.properties, key)))
    assert.match(found.structuredContent._notice, /query.*\bq\b/)
    assert.ok(!JSON.stringify(found).includes('private'))
    assert.deepEqual((await r.tool('pages.find', { q: 'x' })).result.structuredContent, { pages: [] })
    // The record names what an agent sent, however long it was, and stays small enough to open.
    await r.tool('n'.repeat(100_000), {})
    await r.tool('pages.find', { q: 'x', ['a'.repeat(100_000)]: 1 })
    assert.ok((await r.db.prepare('SELECT max(length(row)) n FROM agent_door_audit').first('n')) < 10_000)

    // Words from outside the company are told apart, in the instructions and beside the answer that can hold them.
    assert.match((await r.mcp('server/discover')).result.instructions, /com\.runeditrun\/untrusted/)
    const events = (await r.tool('events.list', {})).result
    assert.equal(events._meta['com.runeditrun/untrusted'], true)
    assert.match(events.structuredContent._notice, /outside the company/)

    // What people outside did says which forms are closed, where the tool says it. An address in a form's id does not leave.
    const outside = async () => (await r.tool('outside.list', { since: '2026-05-01T00:00:00Z' })).result
    const row = (id, value) => r.db.prepare('INSERT INTO test_records(id,value,version) VALUES(?,?,1)').bind(id, value).run()
    await row('signup-1', 'signed-up:2026-05-02T08:00:00.000Z')
    const event = { id: 'signup-1', kind: 'signed_up', at: '2026-05-02T08:00:00.000Z', waits: true, open: { tool: 'synthetic.records.list', args: {} } }
    assert.deepEqual((await outside()).structuredContent, { events: [event], more: false })
    await row('order-form', 'form')
    assert.deepEqual((await outside()).structuredContent, { events: [event], more: false, closed: [] })
    await row('signup-form', 'form:2026-05-01T08:00:00Z')
    assert.deepEqual((await outside()).structuredContent.closed, [{ id: 'signup-form', since: '2026-05-01T08:00:00.000Z' }])
    await row('ada@example.com', 'form:2026-05-01T08:00:00Z')
    const kept = await r.tool('outside.list', { since: '2026-05-01T00:00:00Z' })
    assert.ok(!kept.result?.structuredContent && !JSON.stringify(kept).includes('ada@'), JSON.stringify(kept))
    await r.db.prepare('DELETE FROM test_records').run()

    // A new write stops before any effect or approval request. The corrected call keeps its key.
    const extra = { results: 'private' }
    assert.equal(errorCode({ result: await save(extra) }), 'undeclared_arguments')
    assert.equal(await saved(), 0)
    const first = await save()
    assert.equal(first.isError, false)
    const again = await save(extra)
    assert.equal(again.isError, false, 'a saved answer still returns')
    assert.match(again.structuredContent._notice, /results/)
    assert.deepEqual((await save()).structuredContent, first.structuredContent, 'the saved answer keeps no notice')
    assert.equal(await saved(), 1)
    const held = { ...autonomousPolicy(), rules: [{ id: 'all', class: '*', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }] }
    assert.equal((await r.adopt(held)).status, 200)
    assert.equal(errorCode({ result: await save({ ...extra, id: 'two', idempotency_key: 'two' }) }), 'undeclared_arguments')
    assert.equal(await r.db.prepare('SELECT count(*) n FROM agent_door_approvals').first('n'), 0)
    assert.equal((await r.adopt(held, { paused: true })).status, 200)
    const paused = await save({ ...extra, copy: 'words' })
    assert.equal(errorCode({ result: paused }), 'agents_paused')
    assert.ok(!JSON.stringify(paused).includes('results'))
  } finally { await r.close() }
}
