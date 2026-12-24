import { digest } from '../execution.ts'
import { defineTool, ToolRefusal, type ToolContext } from '../index.ts'

// The yes saves only that it was given. The record itself is read by the repeated call. `acknowledges` left out keeps the default.
export const privateRead = (name: string, acknowledges?: true) => defineTool({
  name, title: 'Private record', description: 'Read one private record.', scope: 'records:read', readOnly: true, untrusted: true, acknowledges,
  classes: ['sensitive'], clauses: ['BASE-AGENT-012'], inputSchema: { type: 'object', properties: {} },
  outputSchema: { type: 'object', anyOf: [
    { type: 'object', properties: { status: { const: 'acknowledged' } }, required: ['status'], additionalProperties: false },
    { type: 'object', properties: { status: { const: 'complete' }, records: { type: 'array', items: { type: 'object' } } }, required: ['status', 'records'], additionalProperties: false },
  ] },
  classify: async (_args, ctx) => [{ class: 'sensitive', facts: { kind: 'records', measure: await ctx.db.prepare('SELECT count(*) AS n FROM test_records').first<number>('n') ?? 0 } }],
  async run(_args, ctx) {
    const state = await ctx.db.prepare("SELECT state FROM agent_door_approvals WHERE json_extract(saved,'$.decision_id')=?").bind(ctx.operationId).first('state')
    if (state === 'executing') return { result: { status: 'acknowledged' } }
    return { result: { status: 'complete', records: (await ctx.db.prepare('SELECT * FROM test_records ORDER BY id').all()).results } }
  },
})

// A one-record opening page. Its source includes later detail. Formatting
// and link labels can change independently of that source.
export function report(readEdge: boolean) {
  async function source(ctx: ToolContext) {
    const grant = await ctx.db.prepare('SELECT granted FROM test_client_grants WHERE client=?').bind(ctx.clientId).first('granted')
    if (!grant) throw new ToolRefusal('forbidden', 'No report access.')
    const { results } = await ctx.db.prepare('SELECT * FROM test_records ORDER BY id').all<{ id: string; value: string; version: number }>()
    return { records: results, proof: { revision: results[0].version, snapshot: await digest([grant, results]) } }
  }
  return defineTool({
    name: 'synthetic.report.page', title: 'Report', description: 'Read the first record in the report.',
    scope: 'records:read', readOnly: true, presentAnswer: true, untrusted: true, classes: ['sensitive'], clauses: ['BASE-AGENT-012'],
    inputSchema: { type: 'object', properties: { live: { type: 'boolean' } } }, outputSchema: { type: 'object' },
    target: () => ({ kind: 'report', id: 'opening' }),
    async classify(_args, ctx) {
      return [{ class: 'sensitive', facts: { kind: 'records', measure: (await source(ctx)).records.length } }]
    },
    fixedRead: async (args, ctx) => args.live ? null : (await source(ctx)).proof,
    async run(args, ctx) {
      const { records, proof } = await source(ctx)
      const label = (id: string) => ctx.db.prepare('SELECT token FROM test_revisions WHERE id=?').bind(id).first<string>('token')
      const page = { ...records[0], total: records.length, groups: [{ name: 'All records', records: records.length }], revision: proof.revision, format: await label('format'),
        nextOffset: 1, ...(ctx.approvedReadId && { continuation: ctx.approvedReadId }) }
      const resources = [{ uri: 'synthetic://record/' + page.id, name: await label('link') ?? page.id }]
      if (readEdge) await fetch('https://records.invalid/status')
      return { result: page, resources, fixedRead: args.live ? undefined : proof }
    },
  })
}
