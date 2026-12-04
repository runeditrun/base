import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runtime } from './runtime.mjs'
import { policyEnvelope } from '../conformance/crypto.mjs'
import { CATALOGUE } from '../policy/catalogue.ts'
import { SCHEMA } from '../policy/document.ts'

const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const ask = { do: 'approval', approver: ['role:owner'], wait: 'P1D' }
const doc = (rules: unknown[]) => ({ schema: SCHEMA, catalogue: CATALOGUE, rules: [{ id: 'ask', class: '*', ...ask }, ...rules], spend: { none: true } })
const drill = { operations: ['synthetic.records.write'], targets: [{ kind: 'record', id: 'redacted:drill' }], plan_sha256: sha('drill-plan'), undo: { kind: 'restore_value', receipt: 'record:drill' } }

test('a grant-scoped rule admits only the reviewed operation, target, plan and undo; every other call asks; unknown selectors are refused', async t => {
  const r = await runtime({ nativeTargets: true, grants: true })
  t.after(() => r.close())
  let key = 0
  const call = async (name: string, args: Record<string, unknown>) => {
    const answer = (await r.tool(name, { ...args, idempotency_key: `grant-${++key}` })).result
    return { outcome: answer._meta?.['com.runeditrun/approval'] ? 'approval_required' : answer._meta?.['com.runeditrun/error']?.code ?? (answer.isError ? 'error' : 'done'), decision: answer._meta?.['com.runeditrun/decision'], answer }
  }

  // Before: a live-style rule narrowed only by seed and agent answers autonomous for any record.
  assert.equal((await r.adopt(doc([{ id: 'agent', class: 'standard', do: 'autonomous', seed: 'synthetic', agent: r.c.agentId }]))).status, 200)
  assert.equal((await call('records.write', { id: 'ordinary', value: 'anything' })).outcome, 'done')

  // After: the same grant narrowed to what was reviewed.
  const adopted = await r.adopt(doc([{ id: 'drill', class: 'standard', do: 'autonomous', seed: 'synthetic', agent: r.c.agentId, ...drill }]))
  assert.equal(adopted.status, 200, JSON.stringify(adopted.body))
  const matched = await call('records.write', { id: 'drill', value: 'drill-plan' })
  assert.equal(matched.outcome, 'done')
  assert.deepEqual(matched.decision.classes.map((item: { rule: string; do: string }) => [item.rule, item.do]), [['drill', 'autonomous']])
  for (const [name, args] of [
    ['records.write', { id: 'ordinary', value: 'drill-plan' }], // another target
    ['records.write', { id: 'drill', value: 'changed-plan' }], // another plan
    ['records.erase', { id: 'drill' }], // another operation
  ] as const) {
    const held = await call(name, args)
    assert.equal(held.outcome, 'approval_required', `${name} ${JSON.stringify(args)}`)
    assert.equal(held.decision.classes[0].rule, 'ask')
  }
  // The tool's declared recovery is part of the grant: a different undo never matches.
  assert.equal((await r.adopt(doc([{ id: 'drill', class: 'standard', do: 'autonomous', ...drill, undo: { kind: 'restore_value', receipt: 'record:other' } }]))).status, 200)
  assert.equal((await call('records.write', { id: 'drill', value: 'drill-plan' })).outcome, 'approval_required')

  // The held call executes after approval with the same grant evidence it was admitted with.
  const held = (await r.tool('records.write', { id: 'ordinary', value: 'approved', idempotency_key: 'grant-approved' })).result
  const approval = held._meta['com.runeditrun/approval'] ?? held._meta['com.runeditrun/error'].approval
  const view = (await r.person(`/agents/api/approvals/${encodeURIComponent(approval.id)}`)).body.approval
  const approved = await r.person(`/agents/api/approvals/${encodeURIComponent(approval.id)}/approve`, { revision: view.revision, summary_sha256: view.summary_sha256 })
  assert.equal(approved.body.approval.state, 'executed', JSON.stringify(approved.body))

  // Receivers refuse selectors they do not enforce, keeping the last valid policy, and report the ones they do only when asked.
  for (const [rule, path] of [
    [{ id: 'future', class: 'standard', do: 'autonomous', zone: 'eu' }, '$.rules[1].zone'],
    [{ id: 'loose', class: 'standard', do: 'autonomous', targets: drill.targets }, '$.rules[1].targets'],
    [{ id: 'daily', class: 'standard', do: 'autonomous', seed: 'synthetic', operations: drill.operations, max_per_day: 3 }, '$.rules[1].max_per_day'],
    [{ id: 'plan', class: 'standard', do: 'autonomous', operations: drill.operations, plan_sha256: 'not-a-digest' }, '$.rules[1].plan_sha256'],
    [{ id: 'undo', class: 'standard', do: 'autonomous', operations: drill.operations, undo: { kind: 'restore', archive_sha256: sha('a'), receipt: 'r' } }, '$.rules[1].undo.receipt'],
  ] as const) {
    const refused = await r.adopt(doc([rule]))
    assert.equal(refused.status, 400)
    assert.deepEqual(refused.body, { code: 'policy_document_invalid', path })
  }
  assert.equal((await call('records.write', { id: 'ordinary', value: 'kept' })).outcome, 'approval_required', 'the last valid policy still answers')
  const answer = async (headers: Record<string, string>) => {
    const value = await policyEnvelope(r.c, doc([{ id: 'drill', class: 'standard', do: 'autonomous', ...drill }]))
    const response = await r.post('/api/rer/agent-policy', { policy: value.policy }, headers)
    r.c.seq = value.payload.seq; r.c.revision = value.payload.revision
    return { status: response.status, body: await response.json() }
  }
  const plain = await answer({})
  assert.equal(plain.status, 200)
  assert.deepEqual(Object.keys(plain.body.door), ['classes'])
  const asked = await answer({ 'Rer-Policy-Fields': '1' })
  assert.ok(['operations', 'targets', 'plan_sha256', 'undo'].every(field => asked.body.door.rule_fields.includes(field)))
})
