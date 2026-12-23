import { stopAddress, STOPS_AT_ONCE, type Stop } from './shape.ts'
import { relayFailed, type RelayProblem, type RelayStops, type RelayWord } from './relay.ts'
import type { NotTold, Standing, StopStore } from './store.ts'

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
  now?(): number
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

/** What the relay said about each address of a list, until when that counts, and whether a letter was checked with it. */
interface Known { until: number; used: boolean; stop?: string | null; invalid?: boolean }

/** The relay's word on a list of addresses, asked before the letters leave and kept in memory for as long as `maxAge` says. */
function relayAhead(relay: RelayStops, now: () => number) {
  const list = new Map<string, Known>()
  let age = 0, pause: { until: number; problem: RelayProblem } | undefined, asking: Promise<unknown> = Promise.resolve()
  async function learn(emails: readonly string[]): Promise<RelayProblem | null> {
    const answer = await relay.ask(emails)
    if (relayFailed(answer)) {
      // Not every letter of the list tries a relay that just failed: the rest is held for a minute, or as long as it asks to wait.
      pause = { problem: answer, until: now() + (answer.seconds ?? 60) * 1000 }
      return answer
    }
    const until = now() + age, invalid = new Set(answer.invalid)
    for (const email of emails) list.set(email, { until, used: false, invalid: invalid.has(email), ...(answer.stopped.has(email) ? { stop: answer.stopped.get(email) } : {}) })
    return null
  }
  /** One question at a time, so letters that are checked side by side share one answer. */
  function inTurn(ask: () => Promise<RelayProblem | null>) {
    const turn = asking.then(ask)
    asking = turn.catch(() => {})
    return turn
  }
  return {
    ahead(emails: readonly string[], maxAge: number) {
      const addresses = [...new Set(emails.flatMap(email => stopAddress(email) ?? []))]
      age = maxAge; pause = undefined
      for (const email of addresses) list.set(email, { ...list.get(email), until: 0, used: false })
      return inTurn(() => learn(addresses))
    },
    /** As `relay.ask`. Addresses of the list are answered from memory. What is too old is asked again, together with the next ones that are. */
    async ask(emails: readonly string[]): Promise<RelayWord | RelayProblem> {
      if (!emails.some(email => list.has(email))) return relay.ask(emails)
      const problem = await inTurn(async () => {
        const old = emails.filter(email => !((list.get(email)?.until ?? 0) > now()))
        if (!old.length) return null
        if (pause && pause.until > now()) return pause.problem
        const next = [...list].flatMap(([email, known]) => known.used || known.until > now() ? [] : email)
        return learn([...new Set([...old, ...next])].slice(0, Math.max(old.length, STOPS_AT_ONCE)))
      })
      if (problem) return problem
      const word: RelayWord = { stopped: new Map(), invalid: [] }
      for (const email of emails) {
        const known = list.get(email)!
        known.used = true
        if (known.stop !== undefined) word.stopped.set(email, known.stop)
        if (known.invalid) word.invalid.push(email)
      }
      return word
    },
  }
}

export function letterCheck<Mail>({ name, store, relay, letter, now = Date.now }: LetterOptions<Mail>) {
  const asked = relay && relayAhead(relay, now)
  /** Before a list of letters: ask the relay about everybody on it at once, up to 1,000 in a call. Each `check` of this instance then uses
   * that answer for `maxAge` milliseconds, 15 minutes when left out, and asks again after it. A stop said here counts at once.
   * Null when it answered or there is none. Otherwise why not: then every letter to them is held, so the list can wait. */
  const ahead = async (emails: readonly string[], { maxAge = 15 * 60_000 }: { maxAge?: number } = {}): Promise<RelayProblem | null> => asked ? asked.ahead(emails, maxAge) : null
  const local = (email: string, stop: NonNullable<Standing['stop']>): Held =>
    ({ email, why: 'stopped', ...stop, message: `${email} asked not to be emailed ${said(stop)}. The letter was not sent.` })

  /** Tell the relay what it does not know yet. A stop counts as told only after the relay took it: one whose address it cannot use
   * is in `invalid`, stays in `notTold`, and is tried again next time. */
  async function tell(emails?: readonly string[]): Promise<{ told: number; invalid: string[] } | RelayProblem> {
    const answer = { told: 0, invalid: [] as string[] }
    if (!relay) return answer
    const id = await relay.id()
    for (let after = 0; ;) {
      const rows = await store.untold(id, after, emails)
      if (!rows.length) return answer
      after = rows.at(-1)!.place
      const latest = new Map<string, string>()
      for (const { email, at } of rows) if ((latest.get(email) ?? '') < at) latest.set(email, at)
      const reply = await relay.tell([...latest].map(([email, at]) => ({ email, at })))
      if (relayFailed(reply)) return reply
      const refused = new Set(reply.invalid)
      await store.markTold(id, rows.map(row => row.place), rows.flatMap(({ email, place }) => refused.has(email) ? place : []))
      answer.told += latest.size - refused.size; answer.invalid.push(...refused)
    }
  }
  /** The stops the relay does not know, for a page the owner reads. Nothing is asked for it. */
  const notTold = async (): Promise<NotTold> => relay ? store.notTold(await relay.id()) : { waiting: 0, refused: [], erased: 0 }

  /** Call before each mail leaves, and again when one waited. An empty answer: it goes. Otherwise it stays, for each address named.
   * One mail can name everybody it is for. With `relay: false` the answer is what this tool knows by itself: for a page, never for a mail that leaves. */
  async function check(mail: Mail, { relay: ask = true }: { relay?: boolean } = {}): Promise<Held[]> {
    const held: Held[] = [], addresses = new Set<string>()
    for (const written of letter(mail)) {
      const email = stopAddress(written)
      if (email) addresses.add(email)
      else held.push(unsure(written, 'cannot be read as one address'))
    }
    const standing = await store.standing([...addresses], mail), open: string[] = []
    for (const [email, { stop, stopped }] of standing) if (stop && stopped) held.push(local(email, stop)); else open.push(email)
    if (!ask || !relay || !asked || !open.length) return held
    const answer = await asked.ask(open)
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

  /** Before a person is erased: their stop reaches the relay while the address can still be read. Null when it knows it, or there is none.
   * With `wait` the erasure waits. Without, waiting would not help, so it goes on and `message` belongs in its answer. */
  async function toldBeforeErasure(emails: readonly string[]): Promise<{ wait: boolean; message: string } | null> {
    const answer = await tell(emails)
    if (relayFailed(answer) && ['unreachable', 'wait'].includes(answer.problem)) return { wait: true,
      message: 'This person asked not to be emailed, and the company’s mail relay could not be told just now. They can be erased once it answers. Try again in a few minutes.' }
    const why = relayFailed(answer) ? problems[answer.problem] : answer.invalid.length ? 'the company’s mail relay cannot use their address' : null
    return why ? { wait: false, message: `This person asked not to be emailed, and ${why}, so the company’s other tools do not know it. ${name} still sends them no letters. Tell the other tools yourself.` } : null
  }
  return { check, ahead, tell, notTold, toldBeforeErasure }
}
