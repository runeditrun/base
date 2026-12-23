import { sha256 } from './digest.ts'
import { stopAddress, STOPS_AT_ONCE } from './shape.ts'

// The company's shared mail relay keeps the stops of all its tools. A tool tells it every stop it hears and asks it before
// each letter. No answer is an answer of its own here, `problem`, so nobody can mistake it for "nobody stopped".

/** What the relay answers a letter to somebody who said stop. A bill, code or order sent with its kind still goes, except after `did_not_ask`. */
export const RELAY_STOPS: readonly string[] = ['business_mail_recipient_opted_out', 'business_mail_recipient_did_not_ask']
/** `key`: it refuses this tool's key. `absent`: it does not offer these calls, or its address is unusable. `unreachable`: no answer.
 * `wait`: asked too often. `unreadable`: it answered, and what it says about these people cannot be read. */
export type RelayProblem = { problem: 'key' | 'absent' | 'unreachable' | 'wait' | 'unreadable'; seconds?: number }
export interface RelayWord { stopped: Map<string, string | null>; invalid: string[] }
export interface RelayStops {
  /** False with settings no call can ever go out with. Letters stay held then as well, and stops travel without the relay. */
  carries: boolean
  /** Tell it stops this tool heard. The same stop with the same time changes nothing there, so a repeat after a lost answer is safe.
   * `invalid` are the addresses it cannot use, whose stops it did not take. A name there that cannot be read or was not sent: `unreadable`, and nothing counts as told. */
  tell(stops: readonly { email: string; at: string }[]): Promise<{ invalid: string[] } | RelayProblem>
  /** Who of these said stop to any tool, and when. The time is null where the relay names none. `invalid` are those it cannot look up.
   * One name in the answer that cannot be read, or that was not asked about, and it says nothing sure about anybody: `unreadable`.
   * Up to 1,000 addresses go in one call, and a longer list in several. */
  ask(emails: readonly string[]): Promise<RelayWord | RelayProblem>
  /** Names this relay and account one way: a stop told to another one is told again. */
  id(): Promise<string>
}
export interface RelaySettings { MAIL_PROVIDER?: string; MAIL_RELAY_URL?: string; MAIL_API_KEY?: string; RER_DEMO?: string }
export const relayFailed = (value: object): value is RelayProblem => 'problem' in value

function relayBase(value: string | undefined) {
  try {
    const url = new URL(value ?? '')
    return url.protocol === 'https:' ? url : null
  } catch { return null }
}

/** Undefined unless this installation sends through the company's relay. With settings that cannot reach it, `carries` is false and every call answers `absent`. */
export function relayStops(env: RelaySettings): RelayStops | undefined {
  if (env.MAIL_PROVIDER !== 'rer' || env.RER_DEMO === '1') return undefined
  const base = relayBase(env.MAIL_RELAY_URL), key = env.MAIL_API_KEY
  async function post(path: string, body: unknown): Promise<Record<string, unknown> | RelayProblem> {
    if (!base || !key) return { problem: 'absent' }
    let response: Response
    try {
      response = await fetch(new URL(path, base), { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    } catch { return { problem: 'unreachable' } }
    if (response.status === 200) {
      const value: unknown = await response.json().catch(() => null)
      return value && typeof value === 'object' && !Array.isArray(value) && !('problem' in value) ? value as Record<string, unknown> : { problem: 'unreadable' }
    }
    await response.body?.cancel()
    const wait = Number(response.headers.get('Retry-After'))
    return response.status === 401 ? { problem: 'key' } : response.status === 429 ? { problem: 'wait', seconds: wait > 0 ? Math.min(Math.ceil(wait), 172_800) : 60 }
      : response.status >= 500 || response.status === 408 ? { problem: 'unreachable' } : { problem: 'absent' }
  }
  /** The addresses it names, each one of those it was given. Null when one cannot be read or was not among them. */
  const meant = (value: unknown, given: readonly string[]) => {
    const sent = new Set(given), read = Array.isArray(value) ? value.map(stopAddress) : [null]
    return read.every(email => email !== null && sent.has(email)) ? read as string[] : null
  }
  return {
    carries: !!base && !!key,
    async tell(stops) {
      const answer = await post('outside/opt-outs', { opt_outs: stops.map(({ email, at }) => ({ email, at })) })
      if (relayFailed(answer)) return answer
      const invalid = meant(answer.invalid, stops.map(({ email }) => email))
      return invalid ? { invalid } : { problem: 'unreadable' }
    },
    async ask(emails) {
      const stopped = new Map<string, string | null>(), invalid: string[] = []
      for (let from = 0; from < emails.length; from += STOPS_AT_ONCE) {
        const part = emails.slice(from, from + STOPS_AT_ONCE), answer = await post('outside/status', { emails: part })
        if (relayFailed(answer)) return answer
        const opted = meant(answer.opted_out, part), unknown = meant(answer.invalid ?? [], part)
        if (!opted || !unknown) return { problem: 'unreadable' }
        const times = new Map<string, string>()
        if (Array.isArray(answer.opt_outs)) for (const item of answer.opt_outs as (Record<string, unknown> | null)[]) {
          const email = stopAddress(item?.email), at = item?.at
          if (email && typeof at === 'string' && !Number.isNaN(Date.parse(at))) times.set(email, new Date(at).toISOString())
        }
        for (const email of opted) stopped.set(email, times.get(email) ?? null)
        invalid.push(...unknown)
      }
      return { stopped, invalid }
    },
    id: () => sha256(`${env.MAIL_RELAY_URL ?? ''}\n${key ?? ''}`).then(value => value.slice(0, 16)),
  }
}
