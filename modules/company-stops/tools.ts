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
  take(stops: readonly unknown[], since: string | undefined, caller: ToolContext): Promise<Taken & Partial<Heard>>
}
const SHOWN = 50

/** `<tool>.stops.read` and `<tool>.stops.take`. Both are standard, also where the answer lists people: a round that waits for the owner's yes
 * leaves the other tools writing to somebody who said stop. The scopes and `allow` decide who may call them. */
export function stopTools({ tool, waiting, read, take }: Calls, { allow, clauses }: StopToolOptions): ToolDefinition[] {
  // The people a call gives and gets.
  const standard = (measure: number) => [{ class: 'standard' as const, facts: { measure } }]
  return [
    defineTool({
      name: `${tool}.stops.read`, title: STOP_CALLS.read.title, description: STOP_CALLS.read.description, scope: STOP_SCOPES.read, readOnly: true, untrusted: true,
      inputSchema: STOP_CALLS.read.input as JsonSchemaObject, outputSchema: STOP_CALLS.read.output, classes: ['standard'], clauses,
      async classify(args, ctx) { await allow(ctx); return standard(await waiting(args.since as string | undefined)) },
      async run(args, ctx) { await allow(ctx); return { result: await read(args.since as string | undefined) } },
    }),
    defineTool({
      name: `${tool}.stops.take`, title: STOP_CALLS.take.title, description: STOP_CALLS.take.description, scope: STOP_SCOPES.take, readOnly: false, untrusted: true,
      inputSchema: STOP_CALLS.take.input as JsonSchemaObject, outputSchema: STOP_CALLS.take.output, classes: ['standard'], clauses,
      async classify(args, ctx) {
        await allow(ctx)
        return standard((args.stops as unknown[]).length + (args.since === undefined ? 0 : await waiting(args.since as string)))
      },
      async summary(args, ctx) {
        await allow(ctx)
        const stops = args.stops as Stop[], more = stops.length - SHOWN
        return { items: [...stops.slice(0, SHOWN).map(({ email, at, said_to }) => `No more letters to ${email}: ${at}, ${said_to}`), ...more > 0 ? [`and ${more} more`] : []] }
      },
      async run(args, ctx) { await allow(ctx); return { result: await take(args.stops as unknown[], args.since as string | undefined, ctx) } },
    }),
  ]
}
