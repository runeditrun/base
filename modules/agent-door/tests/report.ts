import { digest } from '../execution.ts'
import { defineTool, ToolRefusal, type ToolContext } from '../index.ts'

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
    scope: 'records:read', readOnly: true, untrusted: true, classes: ['sensitive'], clauses: ['BASE-AGENT-012'],
    inputSchema: { type: 'object', properties: { live: { type: 'boolean' } } }, outputSchema: { type: 'object' },
    target: () => ({ kind: 'report', id: 'opening' }),
    async classify(_args, ctx) {
      return [{ class: 'sensitive', facts: { kind: 'records', measure: (await source(ctx)).records.length } }]
    },
    fixedRead: async (args, ctx) => args.live ? null : (await source(ctx)).proof,
    async run(args, ctx) {
      const { records, proof } = await source(ctx)
      const label = (id: string) => ctx.db.prepare('SELECT token FROM test_revisions WHERE id=?').bind(id).first<string>('token')
      const page = { ...records[0], total: records.length, revision: proof.revision, format: await label('format'),
        nextOffset: 1, ...(ctx.approvedReadId && { continuation: ctx.approvedReadId }) }
      const resources = [{ uri: 'synthetic://record/' + page.id, name: await label('link') ?? page.id }]
      if (readEdge) await fetch('https://records.invalid/status')
      return { result: page, resources, fixedRead: args.live ? undefined : proof }
    },
  })
}
