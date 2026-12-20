import { exactCommand, recordReceipt } from './stage-receipt.ts'
import { approvalStages, defineTool, reviewedSnapshot, reviewGuard, ToolRefusal } from '../index.ts'

const schema = { type: 'object' as const, properties: { id: { type: 'string', minLength: 1 } }, required: ['id'], additionalProperties: false }

// The installation owner is the sponsor and sole reviewer in this example.
export function stagedTool(db: D1Database) {
  const source = (id: unknown) => db.prepare('SELECT * FROM test_source WHERE id=?').bind(id)
    .first<{ id: string; version: number; owner: string; sponsor_version: number; review: string; decision: string; mark: number }>()
  return defineTool({
    name: 'synthetic.queue.stage', title: 'Process record', description: 'Process a reviewed record once.',
    scope: 'records:write', readOnly: false, inputSchema: schema, outputSchema: schema,
    classes: ['standard'], clauses: ['BASE-AGENT-002'],
    target: args => ({ kind: 'record', id: String(args.id) }),
    revision: async args => (await source(args.id))?.version ?? null,
    summary: args => ({ target: { id: String(args.id) } }),
    classify: () => [{ class: 'standard', facts: { measure: 1 } }],
    async run(args, ctx) {
      const s = approvalStages(ctx)
      const id = s.target.id, record = await source(id)
      const review = record && await reviewedSnapshot(db, record.review, record.decision)
      if (!record || !review || review.version !== record.mark || review.marked_by !== ctx.person.id ||
          args.id !== id || s.target.kind !== 'record') throw new ToolRefusal('conflict', 'Review changed.')
      const mark = reviewGuard(review)
      const gate = `EXISTS(SELECT 1 FROM test_source t JOIN oa_operators o ON o.id=t.owner
          JOIN bs_settings b ON b.singleton=1 AND b.owner_id=t.subject
          JOIN oa_bootstrap boot ON boot.claim_id=o.id
          WHERE t.id=? AND t.version=? AND t.erasing=0 AND t.settled=0 AND t.owner=? AND t.sponsor_version=? AND o.version=t.sponsor_version
            AND o.status='active' AND o.role='owner' AND o.email=? AND t.review=? AND t.decision=? AND t.mark=?
            AND NOT EXISTS(SELECT 1 FROM test_grants WHERE agent=?)
            AND NOT EXISTS(SELECT 1 FROM test_company_policy WHERE tool='synthetic.queue.stage'))
          AND ${mark.sql}`
      const authority = [id, s.version, ctx.person.id, record.sponsor_version, ctx.person.email,
        review.id, review.decision_id, review.version, ctx.agent.id, ...mark.bindings]
      const identity = [s.operationId, s.decisionId, s.approvalId, s.executionId, s.seq, id, s.version]
      const history = (step: string) => db.prepare('INSERT INTO test_history VALUES(?,?)').bind(s.executionId, step)
      // Synthetic network boundary, intercepted in Miniflare.
      const edge = (step: string) => fetch('https://stage.invalid/' + step, { method: 'POST', body: JSON.stringify(identity) })
      await (await edge('before')).body?.cancel()
      await s.queue(db.prepare(`INSERT INTO test_queue(operation,decision,approval,runner,seq,target,version)
        SELECT ?,?,?,?,?,?,? WHERE ${gate} AND NOT EXISTS(SELECT 1 FROM test_queue WHERE target=?)`)
        .bind(...identity, ...authority, id), [history('queued')])
      await (await edge('queued')).body?.cancel()
      await s.claim(db.prepare(`UPDATE test_queue SET attempted=1 WHERE ${exactCommand}
        AND attempted=0 AND receipt IS NULL AND ${gate}`).bind(...identity, ...authority), [history('claimed')])

      // Only the successful claimant crosses this boundary. Evidence confers no authority.
      const reply = await edge('attempt')
      if (!reply.ok) throw new Error('outcome_unknown')
      const observation = await reply.json() as { identity: unknown; receipt: string }
      await recordReceipt(db, identity, observation)
      await s.settle(db.prepare(`UPDATE test_source SET version=version+1, settled=1
        WHERE id=? AND version=? AND settled=0 AND ${gate}
          AND EXISTS(SELECT 1 FROM test_queue WHERE ${exactCommand} AND attempted=1 AND receipt=?)`)
        .bind(id, s.version, ...authority, ...identity, observation.receipt), [history('settled')])
      ctx.emit('record.saved', 'synthetic://record/' + id)
      return { result: { id } }
    },
  })
}
