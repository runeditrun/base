import { readStops, stopAddress, STOPS_AT_ONCE, type Stop, type Unreadable } from './shape.ts'
import { sha256 } from './digest.ts'

// The stops this tool heard, in the order it heard them (schema/0001_company_stops.sql). A stop is found by the one-way
// mark of its address, so it still holds after the person was erased. Nothing here takes a stop away: a yes lives in the
// tool's own records and is compared with the stop each time.

export interface Heard { stops: Stop[]; mark: string; more: boolean; address_unknown: number }
export interface Taken { taken: number; already: number; newer_yes: { email: string; yes_at: string }[]; unreadable: Unreadable[] }
/** Where one address stands: its latest stop, the tool's own later or earlier yes, and whether the stop holds. */
export interface Standing { stop?: { at: string; said_to: string }; yes?: string; stopped: boolean }
export interface StoreOptions<Mail> {
  db: D1Database
  /** The latest yes this tool itself has on record for each of these addresses, as a time with its zone. Leave out those without one.
   * With `mail`, only a yes that was given for letters like this one. Without it, the latest yes to any letter. */
  yes(emails: readonly string[], mail?: Mail): Promise<ReadonlyMap<string, string>>
  /** Every address this tool knows today. With it, a stop kept as a one-way mark is named again once the person is back. */
  known?(): Promise<readonly string[]>
  now?(): number
}
interface Row extends Omit<Stop, 'email'> { place: number; mark: string; email: string | null }

const ERASED = 'Kept after the person was erased'
const addressMark = (address: string) => sha256(`rer-stop\n${address}`)
// The place alone would match again after a restore of an older copy; the row's own mark and time tell the two apart.
const feedMark = (row: Pick<Row, 'place' | 'mark' | 'at'>) => `${row.place}.${row.mark.slice(0, 12)}.${Date.parse(row.at).toString(36)}`
const byMark = async (addresses: Iterable<string>) => new Map(await Promise.all([...addresses].map(async address => [await addressMark(address), address] as const)))

/** For the batch that erases a person: the address and their words go, the stop stays and still holds. */
export async function eraseStops(db: D1Database, emails: readonly unknown[]): Promise<D1PreparedStatement[]> {
  const marks = await byMark(emails.flatMap(value => stopAddress(value) ?? []))
  return marks.size ? [db.prepare('UPDATE rer_stops SET email=NULL,said_to=? WHERE mark IN (SELECT value FROM json_each(?))')
    .bind(ERASED, JSON.stringify([...marks.keys()]))] : []
}

export function stopStore<Mail>({ db, yes, known, now = Date.now }: StoreOptions<Mail>) {
  /** Where these addresses stand for one mail, or for any letter. */
  async function standing(addresses: readonly string[], mail?: Mail): Promise<Map<string, Standing>> {
    const marks = await byMark(new Set(addresses)), answer = new Map<string, Standing>()
    if (!marks.size) return answer
    const { results } = await db.prepare('SELECT s.mark,s.at,s.said_to FROM json_each(?) given JOIN rer_stops s ON s.mark=given.value ORDER BY s.at,s.place DESC')
      .bind(JSON.stringify([...marks.keys()])).all<Pick<Row, 'mark' | 'at' | 'said_to'>>()
    // In the order of their time, so the last one read is the latest.
    const stops = new Map(results.map(({ mark, at, said_to }) => [marks.get(mark)!, { at, said_to }]))
    const given = await yes([...marks.values()], mail), later = new Map<string, string>()
    for (const [written, value] of given) {
      const email = stopAddress(written), time = Date.parse(value)
      if (!email || Number.isNaN(time)) throw new TypeError('The tool’s own yes needs an address and a time')
      const at = new Date(time).toISOString()
      if ((later.get(email) ?? '') < at) later.set(email, at)
    }
    for (const address of marks.values()) {
      const stop = stops.get(address), yesAt = later.get(address)
      answer.set(address, { ...(stop ? { stop } : {}), ...(yesAt ? { yes: yesAt } : {}), stopped: !!stop && (!yesAt || stop.at >= yesAt) })
    }
    return answer
  }

  /** Of these marks, those whose person was erased and is not back: a later stop must not write their address down again. */
  async function erasedMarks(marks: readonly string[]) {
    if (!marks.length) return new Set<string>()
    // SQLite reads `email` from the row that has the latest time.
    const { results } = await db.prepare('SELECT mark,email,max(at) FROM rer_stops WHERE mark IN (SELECT value FROM json_each(?)) GROUP BY mark')
      .bind(JSON.stringify(marks)).all<Pick<Row, 'mark' | 'email'>>()
    const erased = new Set(results.flatMap(({ mark, email }) => email === null ? [mark] : []))
    if (erased.size && known) for (const mark of (await byMark((await known()).flatMap(value => stopAddress(value) ?? []))).keys()) erased.delete(mark)
    return erased
  }

  /** Take stops from anywhere. `told` names the relay that already knows them. */
  async function take(rows: readonly unknown[], told: string | null = null): Promise<Taken & { given: Stop[] }> {
    const { stops, unreadable } = readStops(rows, now()), before = await standing(stops.map(stop => stop.email))
    const answer: Taken = { taken: 0, already: 0, newer_yes: [], unreadable }, add: (Omit<Stop, 'email'> & { mark: string; email: string | null })[] = [], again: string[] = []
    for (const stop of stops) {
      const { stop: held, yes: yesAt, stopped } = before.get(stop.email)!
      // A later stop is kept and passed on although one already holds here: another tool may have had a yes in between.
      if (stopped && held!.at >= stop.at) { answer.already++; continue }
      if (yesAt && yesAt > stop.at) answer.newer_yes.push({ email: stop.email, yes_at: yesAt })
      else answer.taken++
      if (held && held.at >= stop.at) continue
      // Kept also under a later yes, so the other tools and the relay hear of it from here.
      const mark = await addressMark(stop.email)
      add.push({ ...stop, mark })
      if (stopped) again.push(mark)
    }
    const erased = await erasedMarks(again)
    for (const row of add) if (erased.has(row.mark)) Object.assign(row, { email: null, said_to: ERASED })
    if (add.length) await db.prepare(`INSERT INTO rer_stops(mark,email,at,said_to,told)
      SELECT value->>'$.mark',value->>'$.email',value->>'$.at',value->>'$.said_to',?2 FROM json_each(?1)
      WHERE NOT EXISTS(SELECT 1 FROM rer_stops held WHERE held.mark=value->>'$.mark' AND held.at>=value->>'$.at') ORDER BY key`)
      .bind(JSON.stringify(add), told).run()
    return { ...answer, given: stops }
  }

  /** The place after which this mark reads on: the start for an empty mark, or for one from before a restore. */
  async function placeOf(since: string) {
    const place = /^([1-9]\d{0,15})\./.exec(since)?.[1]
    if (!place) return 0
    const row = await db.prepare('SELECT place,mark,at FROM rer_stops WHERE place=?').bind(Number(place)).first<Pick<Row, 'place' | 'mark' | 'at'>>()
    return row && feedMark(row) === since ? row.place : 0
  }
  /** Every stop heard since the mark, also one with a later yes here: that yes was given to this tool alone. */
  async function read(since = '', given: readonly Stop[] = []): Promise<Heard> {
    const from = await placeOf(since)
    const { results } = await db.prepare('SELECT place,mark,email,at,said_to FROM rer_stops WHERE place>? ORDER BY place LIMIT ?').bind(from, STOPS_AT_ONCE + 1).all<Row>()
    const page = results.slice(0, STOPS_AT_ONCE), last = page.at(-1)
    const gave = new Map(await Promise.all(given.map(async stop => [await addressMark(stop.email), stop.at] as const)))
    const heard = page.filter(row => !((gave.get(row.mark) ?? '') >= row.at))
    const names = known && heard.some(row => row.email === null)
      ? await byMark((await known()).flatMap(value => stopAddress(value) ?? [])) : new Map<string, string>()
    const stops = heard.flatMap(({ email, mark, at, said_to }) => {
      const address = email ?? names.get(mark)
      return address ? [{ email: address, at, said_to }] : []
    })
    return { stops, mark: last ? feedMark(last) : from ? since : '0', more: results.length > page.length, address_unknown: heard.length - stops.length }
  }
  /** How many stops one read since this mark goes through. */
  async function waiting(since = '') {
    const row = await db.prepare('SELECT count(*) AS n FROM (SELECT 1 FROM rer_stops WHERE place>? LIMIT ?)').bind(await placeOf(since), STOPS_AT_ONCE).first<{ n: number }>()
    return row!.n
  }

  /** Stops the relay does not know yet and whose address is still readable, all or those of these addresses. */
  async function untold(relay: string, addresses?: readonly string[]) {
    const marks = addresses && JSON.stringify([...(await byMark(addresses)).keys()])
    const { results } = await db.prepare(`SELECT place,email,at FROM rer_stops WHERE email IS NOT NULL AND told IS NOT ?1${marks ? ' AND mark IN (SELECT value FROM json_each(?3))' : ''} ORDER BY place LIMIT ?2`)
      .bind(relay, STOPS_AT_ONCE, ...(marks ? [marks] : [])).all<{ place: number; email: string; at: string }>()
    return results
  }
  const markTold = async (relay: string, places: readonly number[]) => {
    await db.prepare('UPDATE rer_stops SET told=? WHERE place IN (SELECT value FROM json_each(?))').bind(relay, JSON.stringify(places)).run()
  }
  return { standing, take, read, waiting, untold, markTold }
}
export type StopStore<Mail> = ReturnType<typeof stopStore<Mail>>
