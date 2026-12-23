import { stopAddress, type Stop } from './shape.ts'
import { relayFailed, type RelayProblem, type RelayStops } from './relay.ts'
import type { Standing, StopStore } from './store.ts'

// The check before a letter leaves, and what the company's mail relay is told. What a letter is, the tool says.

/** Why a letter does not go to one address. `message` is ready for a person or an agent to read. */
export interface Held {
  email: string
  /** `stopped`: they said stop. `relay`: whether they did could not be asked, so the letter waits. `address`: nobody can be looked up under it. */
  why: 'stopped' | 'relay' | 'address'
  at?: string; said_to?: string; message: string
}
export interface LetterOptions<Mail> {
  name: string; store: StopStore<Mail>; relay: RelayStops | undefined
  letter(mail: Mail): readonly string[]
}
/** What a stop says when the relay is where this tool heard of it. */
const FROM_RELAY = 'The company’s mail relay'
const problems: Record<RelayProblem['problem'], string> = {
  unreachable: 'the company’s mail relay did not answer', wait: 'the company’s mail relay asked to wait',
  key: 'the company’s mail relay refused this tool’s key', absent: 'the company’s mail relay cannot be asked with these settings',
  unreadable: 'the company’s mail relay gave an answer that cannot be read',
}
const unsure = (email: string, reason: string): Held => ({ email, why: 'address',
  message: `${email} ${reason}, so nobody can tell whether they asked not to be emailed. The letter was not sent.` })
const said = (stop: Pick<Stop, 'at' | 'said_to'>) => `on ${stop.at.slice(0, 10)} (${stop.said_to})`

export function letterCheck<Mail>({ name, store, relay, letter }: LetterOptions<Mail>) {
  const local = (email: string, stop: NonNullable<Standing['stop']>): Held =>
    ({ email, why: 'stopped', ...stop, message: `${email} asked not to be emailed ${said(stop)}. The letter was not sent.` })

  /** Tell the relay what it does not know yet. A stop counts as told only after the relay answered, so none is lost. */
  async function tell(emails?: readonly string[]): Promise<{ told: number; invalid: string[] } | RelayProblem> {
    const answer = { told: 0, invalid: [] as string[] }
    if (!relay) return answer
    const id = await relay.id()
    for (;;) {
      const rows = await store.untold(id, emails)
      if (!rows.length) return answer
      const latest = new Map<string, string>()
      for (const { email, at } of rows) if ((latest.get(email) ?? '') < at) latest.set(email, at)
      const reply = await relay.tell([...latest].map(([email, at]) => ({ email, at })))
      if (relayFailed(reply)) return reply
      await store.markTold(id, rows.map(row => row.place))
      answer.told += latest.size; answer.invalid.push(...reply.invalid)
    }
  }

  /** Call before each mail leaves, and again when one waited. An empty answer: it goes. Otherwise it stays, for each address named. */
  async function check(mail: Mail): Promise<Held[]> {
    const held: Held[] = [], addresses = new Set<string>()
    for (const written of letter(mail)) {
      const email = stopAddress(written)
      if (email) addresses.add(email)
      else held.push(unsure(written, 'cannot be read as one address'))
    }
    const standing = await store.standing([...addresses], mail), open: string[] = []
    for (const [email, { stop, stopped }] of standing) if (stop && stopped) held.push(local(email, stop)); else open.push(email)
    if (!relay || !open.length) return held
    const answer = await relay.ask(open)
    if (relayFailed(answer)) return [...held, ...open.map((email): Held => ({ email, why: 'relay',
      message: `Whether ${email} asked not to be emailed is not known: ${problems[answer.problem]}. The letter was not sent and can be tried again.` }))]
    const learned: Stop[] = [], any = await store.standing(open.filter(email => answer.stopped.get(email) === null))
    for (const email of open) {
      if (!answer.stopped.has(email)) {
        if (answer.invalid.includes(email)) held.push(unsure(email, 'is no address the company’s mail relay can look up'))
        continue
      }
      const day = answer.stopped.get(email) ?? null, yes = standing.get(email)!.yes
      // Without a day a yes on record here, to any letter, cannot be older or later: the yes stays as it is, and nothing is recorded.
      const at = day ?? (any.get(email)!.yes ? undefined : new Date().toISOString())
      if (at) learned.push({ email, at, said_to: FROM_RELAY })
      held.push({ email, why: 'stopped', ...(at ? { at } : {}), said_to: FROM_RELAY,
        message: `${email} asked another tool of this company not to be emailed${day ? `, on ${day.slice(0, 10)}` : ''} (${FROM_RELAY}).${
          yes && !(day && day >= yes) ? ` Their yes to ${name} on ${yes.slice(0, 10)} stays, but the relay does not lift a stop and refuses the letter.` : ''} The letter was not sent.` })
    }
    if (learned.length) await store.take(learned, await relay.id())
    return held
  }

  /** Before a person is erased: their stop reaches the relay while the address can still be read. A sentence when it could not, and then the erasure waits. */
  async function toldBeforeErasure(emails: readonly string[]): Promise<string | null> {
    const answer = await tell(emails)
    return relayFailed(answer) && ['unreachable', 'wait'].includes(answer.problem)
      ? 'This person asked not to be emailed, and the company’s mail relay could not be told just now. They can be erased once it answers. Try again in a few minutes.' : null
  }
  return { check, tell, toldBeforeErasure }
}
