import type { ToolContext } from '../agent-door/index.ts'
import { letterCheck } from './letters.ts'
import { relayFailed, relayStops, type RelaySettings } from './relay.ts'
import { STOP_ROUND } from './shape.ts'
import { stopStore, type Heard, type StoreOptions, type Taken } from './store.ts'
import { stopTools, type StopToolOptions } from './tools.ts'

export { STOP_CALLS, STOP_ROUND, STOP_SCOPES, STOPS_AT_ONCE, readStops, stopAddress, stopTime, type Stop, type Unreadable } from './shape.ts'
export { RELAY_STOPS, relayStops, type RelayProblem, type RelaySettings, type RelayStops } from './relay.ts'
export type { Held } from './letters.ts'
export { eraseStops, type Heard, type NotTold, type OwnRecords, type OwnStop, type Recording, type Standing, type Taken } from './store.ts'

/** `Caller`: what the tool itself hands to `take` for `record`, beside the door's context. */
export interface CompanyStopsOptions<Mail, Caller = never> extends StoreOptions<Mail, Caller> {
  /** The tool's id in its agent door, such as `base`. */
  tool: string
  /** The tool's name as people read it. */
  name: string
  /** Who gets a letter with this mail. Nobody when it is a bill, a receipt, a sign-in code, an order, an appointment or a mail to the company's own team. */
  letter(mail: Mail): readonly string[]
  /** The tool's mail settings. Leave them out where mail is not really sent. */
  relay?: RelaySettings
}

/** Who asked this company not to write to them: construct per request, or once for a list of letters that asks `ahead`. README.md says what each part does. */
export function createCompanyStops<Mail, Caller = never>(options: CompanyStopsOptions<Mail, Caller>) {
  const store = stopStore(options), relay = options.relay && relayStops(options.relay)
  const { check, ahead, tell, notTold, toldBeforeErasure } = letterCheck({ name: options.name, store, relay, letter: options.letter, now: options.now })
  const read = (since?: string) => store.read(since)
  /** Take stops, from a person's click or another tool, and tell the relay. A relay that is down hears them from the schedule. */
  async function take(stops: readonly unknown[], since?: string, caller?: Caller | ToolContext): Promise<Taken & Partial<Heard>> {
    const { given, ...answer } = await store.take(stops, { caller })
    // These first: the address of somebody who was erased is not kept, so the relay can hear of their stop only now.
    if (!relayFailed(await tell(given.map(({ email }) => email)))) await tell()
    return since === undefined ? answer : { ...answer, ...await store.read(since, given) }
  }
  return {
    read, take, check, ahead, tell, notTold, toldBeforeErasure,
    tools: (tools: StopToolOptions) => stopTools({ tool: options.tool, waiting: store.waiting, read, take }, tools),
    /** Whether the company's mail relay brings stops to and from this tool. False without it, and with settings it can never be reached with:
     * then an agent carries them. It says nothing about a relay that is down or refuses the key: for that, `check` holds the letter. */
    carried: !!relay?.carries,
    /** One paragraph for the door's `instructions`. */
    round: STOP_ROUND(options.tool, !!relay?.carries),
  }
}
