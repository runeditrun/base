import { readStops, stopAddress, STOPS_AT_ONCE, type Stop, type Unreadable } from './shape.ts'
import { sha256 } from './digest.ts'
import type { ToolContext } from '../agent-door/index.ts'

// The stops this tool heard, in the order it heard them (schema/0001_company_stops.sql). A stop is found by the one-way
// mark of its address, so it still holds after the person was erased. Nothing here takes a stop away: a yes lives in the
// tool's own records and is compared with the stop each time.

export interface Heard { stops: Stop[]; mark: string; more: boolean; address_unknown: number }
export interface Taken { taken: number; already: number; newer_yes: { email: string; yes_at: string }[]; unreadable: Unreadable[] }
/** Where one address stands: its latest stop, the tool's own later or earlier yes, and whether the stop holds.
 * `kept`: the latest time in `rer_stops`. `erased`: the tool's own records say this person was erased. */
export interface Standing { stop?: OwnStop; yes?: string; stopped: boolean; kept?: string; erased?: boolean }
/** A stop from the tool's own records. Without `at` nobody knows when it was said: then no yes outlasts it. */
export interface OwnStop { at?: string; said_to: string }
/** What only the tool can recognise, such as salted digests of addresses in a table of its own. */
export interface OwnRecords {
  /** Of these addresses, those the tool knows a stop of, and those whose person it erased. Leave out the others. */
  find(emails: readonly string[]): Promise<ReadonlyMap<string, { stop?: OwnStop; erased?: boolean }>>
  /** How many stops it holds whose address it cannot tell. `read` adds them to `address_unknown` when it reads from the start. */
  unknown?(): Promise<number>
}
/** People whose stop the relay does not know. `waiting`: it has not taken them yet, and they are told again by themselves. `refused`: it cannot use the
 * address (up to 1,000 of them), so other tools hear of the stop only from a person. `erased`: their address is no longer here to tell. */
export interface NotTold { waiting: number; refused: Stop[]; erased: number }
/** A stop as it is about to be stored. `erased`: it is kept without the address, so a tool must not write the address down either.
 * `yes_at`: the tool's own later yes, which stays. */
export interface Recording extends Stop { erased: boolean; yes_at?: string }
export interface StoreOptions<Mail, Caller = never> {
  db: D1Database
  /** The latest yes this tool itself has on record for each of these addresses, as a time with its zone. Leave out those without one.
   * With `mail`, only a yes that was given for letters like this one. Without it, the latest yes to any letter.
   * A tool that records no yes leaves `yes` out: a stop then holds for good. */
  yes?(emails: readonly string[], mail?: Mail): Promise<ReadonlyMap<string, string>>
  /** Every address this tool knows today. With it, a stop kept as a one-way mark is named again once the person is back. */
  known?(): Promise<readonly string[]>
  /** Stops and erased people the tool keeps in records of its own that `take` cannot copy. */
  own?: OwnRecords
  /** Statements of the tool's own for the batch that stores these stops: `before` them, such as the check that the caller still may, and
   * `after` them. When one fails, nothing is stored and `take` throws. Asked only when something is stored. The caller is what `take` was
   * given: the door's context in an agent call, nothing for a stop learned from the relay. */
  record?(stops: readonly Recording[], caller?: Caller | ToolContext): Promise<{ before?: D1PreparedStatement[]; after?: D1PreparedStatement[] }>
  now?(): number
}
interface Row extends Omit<Stop, 'email'> { place: number; mark: string; email: string | null }

const ERASED = 'Kept after the person was erased'
const refusedBy = (relay: string) => `refused:${relay}`
const addressMark = (address: string) => sha256(`rer-stop\n${address}`)
// The place alone would match again after a restore of an older copy; the row's own mark and time tell the two apart.
const feedMark = (row: Pick<Row, 'place' | 'mark' | 'at'>) => `${row.place}.${row.mark.slice(0, 12)}.${Date.parse(row.at).toString(36)}`
const byMark = async (addresses: Iterable<string>) => new Map(await Promise.all([...addresses].map(async address => [await addressMark(address), address] as const)))

/** An address and a time the tool hands in from its own records. */
function ownTime(written: string, value?: string) {
  const email = stopAddress(written), time = value === undefined ? 0 : Date.parse(value)
  if (!email || Number.isNaN(time)) throw new TypeError('The tool’s own yes or stop needs an address and a time')
  return { email, at: new Date(time).toISOString() }
}

/** For the batch that erases a person, also one who never said stop: the address and their words go, a stop stays and still
 * holds, and a mark without a time, which is no stop, keeps a later stop from bringing the address back. */
export async function eraseStops(db: D1Database, emails: readonly unknown[]): Promise<D1PreparedStatement[]> {
  const marks = JSON.stringify([...(await byMark(emails.flatMap(value => stopAddress(value) ?? []))).keys()])
  return marks === '[]' ? [] : [
    db.prepare('UPDATE rer_stops SET email=NULL,said_to=? WHERE mark IN (SELECT value FROM json_each(?))').bind(ERASED, marks),
    db.prepare(`INSERT INTO rer_stops(mark,said_to) SELECT DISTINCT value,'Erased without a stop' FROM json_each(?)
      WHERE NOT EXISTS(SELECT 1 FROM rer_stops held WHERE held.mark=value)`).bind(marks),
  ]
}

export function stopStore<Mail, Caller = never>({ db, yes, known, own, record, now = Date.now }: StoreOptions<Mail, Caller>) {
  /** Where these addresses stand for one mail, or for any letter. */
  async function standing(addresses: readonly string[], mail?: Mail): Promise<Map<string, Standing>> {
    const marks = await byMark(new Set(addresses)), answer = new Map<string, Standing>()
    if (!marks.size) return answer
    const { results } = await db.prepare('SELECT s.mark,s.at,s.said_to FROM json_each(?) given JOIN rer_stops s ON s.mark=given.value WHERE s.at IS NOT NULL ORDER BY s.at,s.place DESC')
      .bind(JSON.stringify([...marks.keys()])).all<Pick<Row, 'mark' | 'at' | 'said_to'>>()
    // In the order of their time, so the last one read is the latest.
    const stops = new Map(results.map(({ mark, at, said_to }) => [marks.get(mark)!, { at, said_to }]))
    const later = new Map<string, string>()
    for (const [written, value] of await yes?.([...marks.values()], mail) ?? []) {
      const { email, at } = ownTime(written, value)
      if ((later.get(email) ?? '') < at) later.set(email, at)
    }
    const owned = new Map<string, { stop?: OwnStop; erased?: boolean }>()
    for (const [written, { stop, erased }] of await own?.find([...marks.values()]) ?? []) {
      owned.set(ownTime(written).email, { erased, ...(stop ? { stop: { said_to: stop.said_to, ...(stop.at === undefined ? {} : { at: ownTime(written, stop.at).at }) } } : {}) })
    }
    for (const address of marks.values()) {
      const kept = stops.get(address), { stop: mine, erased } = owned.get(address) ?? {}, yesAt = later.get(address)
      const stop = kept && !(mine?.at && mine.at > kept.at) ? kept : mine
      answer.set(address, { ...(stop ? { stop } : {}), ...(yesAt ? { yes: yesAt } : {}), ...(kept ? { kept: kept.at } : {}), ...(erased ? { erased } : {}),
        stopped: !!stop && (!yesAt || !stop.at || stop.at >= yesAt || !!mine && !mine.at) })
    }
    return answer
  }

  /** Of these marks, those whose person was erased, here or by the tool's own records, and whether they are back: until then a later stop
   * must not write their address down again. */
  async function erasedMarks(rows: readonly { mark: string; own?: boolean }[]) {
    if (!rows.length) return new Map<string, boolean>()
    // An erasure empties every row of the mark, so an address on one of them was written after it, once the person was back.
    const { results } = await db.prepare('SELECT mark,count(email) AS named FROM rer_stops WHERE mark IN (SELECT value FROM json_each(?)) GROUP BY mark')
      .bind(JSON.stringify(rows.map(({ mark }) => mark))).all<{ mark: string; named: number }>()
    const named = new Map(results.map(row => [row.mark, row.named > 0]))
    const erased = rows.filter(({ mark, own }) => named.has(mark) ? !named.get(mark) : own)
    const back = erased.length && known ? await byMark((await known()).flatMap(value => stopAddress(value) ?? [])) : new Map<string, string>()
    return new Map(erased.map(({ mark }) => [mark, back.has(mark)]))
  }

  /** Take stops from anywhere. `told` names the relay that already knows them. */
  async function take(rows: readonly unknown[], { told = null, caller }: { told?: string | null; caller?: Caller | ToolContext } = {}): Promise<Taken & { given: Stop[] }> {
    const { stops, unreadable } = readStops(rows, now()), before = await standing(stops.map(stop => stop.email))
    const answer: Taken = { taken: 0, already: 0, newer_yes: [], unreadable }, add: (Stop & { mark: string; erased?: boolean })[] = []
    for (const stop of stops) {
      const { stop: held, yes: yesAt, stopped, kept } = before.get(stop.email)!
      // A later stop is kept and passed on although one already holds here: another tool may have had a yes in between.
      if (stopped && held!.at && held!.at >= stop.at) answer.already++
      else if (yesAt && yesAt > stop.at) answer.newer_yes.push({ email: stop.email, yes_at: yesAt })
      else answer.taken++
      // One the tool held only in its own records is kept too: with its address the other tools and the relay can hear of it.
      if (kept && kept >= stop.at) continue
      // Kept also under a later yes, so the other tools and the relay hear of it from here.
      add.push({ ...stop, mark: await addressMark(stop.email) })
    }
    const erased = await erasedMarks(add.map(({ mark, email }) => ({ mark, own: before.get(email)!.erased })))
    // Whoever has a yes on record here is back too.
    for (const row of add) if (erased.has(row.mark)) row.erased = !erased.get(row.mark) && !before.get(row.email)!.yes
    if (!add.length) return { ...answer, given: stops }
    const recording = add.map(({ email, at, said_to, erased = false }): Recording => {
      const { yes: yes_at } = before.get(email)!
      return { email, at, said_to, erased, ...(yes_at && yes_at > at ? { yes_at } : {}) }
    })
    const ownStatements = await record?.(recording, caller)
    // An erasure that commits right before this insert counts as well: the insert looks once more.
    const insert = db.prepare(`INSERT INTO rer_stops(mark,email,at,said_to,told)
      SELECT value->>'$.mark',iif(erased,NULL,value->>'$.email'),value->>'$.at',iif(erased,?3,value->>'$.said_to'),?2 FROM (SELECT key,value,
        coalesce(value->>'$.erased',(SELECT count(*)>0 AND count(gone.email)=0 FROM rer_stops gone WHERE gone.mark=value->>'$.mark')) AS erased FROM json_each(?1))
      WHERE NOT EXISTS(SELECT 1 FROM rer_stops held WHERE held.mark=value->>'$.mark' AND held.at>=value->>'$.at') ORDER BY key`)
      .bind(JSON.stringify(add), told, ERASED)
    await db.batch([...ownStatements?.before ?? [], insert, ...ownStatements?.after ?? []])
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
    const { results } = await db.prepare('SELECT place,mark,email,at,said_to FROM rer_stops WHERE place>? AND at IS NOT NULL ORDER BY place LIMIT ?').bind(from, STOPS_AT_ONCE + 1).all<Row>()
    const page = results.slice(0, STOPS_AT_ONCE), last = page.at(-1)
    const gave = new Map(await Promise.all(given.map(async stop => [await addressMark(stop.email), stop.at] as const)))
    const heard = page.filter(row => !((gave.get(row.mark) ?? '') >= row.at))
    const names = known && heard.some(row => row.email === null)
      ? await byMark((await known()).flatMap(value => stopAddress(value) ?? [])) : new Map<string, string>()
    const stops = heard.flatMap(({ email, mark, at, said_to }) => {
      const address = email ?? names.get(mark)
      return address ? [{ email: address, at, said_to }] : []
    })
    const unknown = from ? 0 : await own?.unknown?.() ?? 0
    return { stops, mark: last ? feedMark(last) : from ? since : '0', more: results.length > page.length, address_unknown: heard.length - stops.length + unknown }
  }
  /** How many stops one read since this mark goes through. */
  async function waiting(since = '') {
    const row = await db.prepare('SELECT count(*) AS n FROM (SELECT 1 FROM rer_stops WHERE place>? AND at IS NOT NULL LIMIT ?)').bind(await placeOf(since), STOPS_AT_ONCE).first<{ n: number }>()
    return row!.n
  }

  /** Stops after this place that the relay does not know: all whose address is kept here, or those of these addresses, also of a person who was erased. */
  async function untold(relay: string, after: number, addresses?: readonly string[]) {
    const marks = addresses && await byMark(addresses)
    const { results } = await db.prepare(`SELECT place,mark,email,at FROM rer_stops WHERE place>?2 AND at IS NOT NULL AND told IS NOT ?1 AND ${marks ? 'mark IN (SELECT value FROM json_each(?4))' : 'email IS NOT NULL'} ORDER BY place LIMIT ?3`)
      .bind(relay, after, STOPS_AT_ONCE, ...(marks ? [JSON.stringify([...marks.keys()])] : [])).all<Row>()
    return results.map(({ place, mark, email, at }) => ({ place, at, email: email ?? marks!.get(mark)! }))
  }
  const markTold = async (relay: string, places: readonly number[], refused: readonly number[]) => {
    await db.prepare('UPDATE rer_stops SET told=iif(place IN (SELECT value FROM json_each(?3)),?4,?1) WHERE place IN (SELECT value FROM json_each(?2))')
      .bind(relay, JSON.stringify(places), JSON.stringify(refused), refusedBy(relay)).run()
  }
  /** What this relay does not know, for the owner to see. */
  async function notTold(relay: string): Promise<NotTold> {
    const [refused, rest] = await db.batch<{ email: string; at: string; said_to: string } & Omit<NotTold, 'refused'>>([
      db.prepare('SELECT email,max(at) AS at,said_to FROM rer_stops WHERE told=? AND at IS NOT NULL AND email IS NOT NULL GROUP BY mark ORDER BY place LIMIT ?').bind(refusedBy(relay), STOPS_AT_ONCE),
      db.prepare(`SELECT count(DISTINCT iif(email IS NOT NULL AND told IS NOT ?2,mark,NULL)) AS waiting,count(DISTINCT iif(email IS NULL,mark,NULL)) AS erased
        FROM rer_stops WHERE at IS NOT NULL AND told IS NOT ?1`).bind(relay, refusedBy(relay)),
    ])
    return { ...rest!.results[0]!, refused: refused!.results }
  }
  return { standing, take, read, waiting, untold, markTold, notTold }
}
export type StopStore<Mail, Caller = never> = ReturnType<typeof stopStore<Mail, Caller>>
