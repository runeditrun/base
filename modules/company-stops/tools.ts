import { defineTool, type JsonSchemaObject, type ToolContext, type ToolDefinition } from '../agent-door/index.ts'
import { STOP_CALLS, STOP_SCOPES, type Stop } from './shape.ts'
import type { Heard, Taken } from './store.ts'

export interface StopToolOptions {
  /** The tool's own check that this person may see and change who is written to. Throws a ToolRefusal when they may not. */
  allow(ctx: ToolContext): void | Promise<void>
  /** The seed's contract clauses these calls carry. */
  clauses: string[]
}
interface Calls {
  tool: string
  waiting(since?: string): Promise<number>
  read(since?: string): Promise<Heard>
  take(stops: readonly unknown[], since?: string): Promise<Taken & Partial<Heard>>
}
const SHOWN = 50

/** `<tool>.stops.read` and `<tool>.stops.take`. An answer that lists people is a personal read, so take is one too when it gets `since`. */
export function stopTools({ tool, waiting, read, take }: Calls, { allow, clauses }: StopToolOptions): ToolDefinition[] {
  const personal = async (since?: unknown) => ({ class: 'sensitive' as const, facts: { measure: await waiting(since as string | undefined), kind: 'personal' } })
  return [
    defineTool({
      name: `${tool}.stops.read`, title: STOP_CALLS.read.title, description: STOP_CALLS.read.description, scope: STOP_SCOPES.read, readOnly: true, untrusted: true,
      inputSchema: STOP_CALLS.read.input as JsonSchemaObject, outputSchema: STOP_CALLS.read.output, classes: ['sensitive'], clauses,
      async classify(args, ctx) { await allow(ctx); return [await personal(args.since)] },
      async run(args, ctx) { await allow(ctx); return { result: await read(args.since as string | undefined) } },
    }),
    defineTool({
      name: `${tool}.stops.take`, title: STOP_CALLS.take.title, description: STOP_CALLS.take.description, scope: STOP_SCOPES.take, readOnly: false, untrusted: true,
      inputSchema: STOP_CALLS.take.input as JsonSchemaObject, outputSchema: STOP_CALLS.take.output, classes: ['standard', 'sensitive'], clauses,
      async classify(args, ctx) {
        await allow(ctx)
        return [{ class: 'standard', facts: { measure: (args.stops as unknown[]).length } }, ...args.since === undefined ? [] : [await personal(args.since)]]
      },
      async summary(args, ctx) {
        await allow(ctx)
        const stops = args.stops as Stop[], more = stops.length - SHOWN
        return { items: [...stops.slice(0, SHOWN).map(({ email, at, said_to }) => `No more letters to ${email}: ${at}, ${said_to}`), ...more > 0 ? [`and ${more} more`] : []] }
      },
      async run(args, ctx) { await allow(ctx); return { result: await take(args.stops as unknown[], args.since as string | undefined) } },
    }),
  ]
}
