// What the tools of one company tell each other about people who said "do not write to me": the two calls, their
// fields, and how an address and a time are read. Every tool answers in this shape, so one agent can carry the list.

export interface Stop { email: string; at: string; said_to: string }
export const STOPS_AT_ONCE = 1000
export const STOP_SCOPES = { read: 'stops:read', take: 'stops:write' } as const

/** The one spelling of an address: without a name around it, `mailto:`, spaces or capitals. Null when it is not one address. */
export function stopAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const written = value.trim(), named = /^[^<>]*<([^<>]+)>$/.exec(written)
  const [local, domain, more] = (named ? named[1]! : written).trim().replace(/^mailto:/i, '').split('@')
  if (!local || !domain || more !== undefined || /[\s<>",;:()\\]/.test(local + domain) || /['/?#%[\]]/.test(domain) || value.length > 320) return null
  try {
    const host = new URL('http://' + domain).hostname.replace(/\.$/, '')
    return host.includes('.') && !/^[\d.]+$/.test(host) ? `${local.normalize('NFC').toLowerCase()}@${host}` : null
  } catch { return null }
}

/** When it was said. A day alone means its last moment, so a yes from the same day does not outlast it. Never later than now. Null when it is no date. */
export function stopTime(value: unknown, now: number): string | null {
  if (typeof value !== 'string') return null
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value)
  if (!day && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return null
  const time = Date.parse(day ? value + 'T23:59:59.999Z' : value), midnight = Date.parse(value.slice(0, 10) + 'T00:00:00Z')
  // 31 February is no day, with a time after it or without.
  if (Number.isNaN(time) || Number.isNaN(midnight) || new Date(midnight).toISOString().slice(0, 10) !== value.slice(0, 10)) return null
  return new Date(Math.min(time, now)).toISOString()
}

export interface Unreadable { row: number; why: 'address' | 'day' | 'said_to' }
/** Rows a tool can take, one for each address with the latest time, and the rows it cannot read. */
export function readStops(rows: readonly unknown[], now: number): { stops: Stop[]; unreadable: Unreadable[] } {
  const latest = new Map<string, Stop>(), unreadable: Unreadable[] = []
  rows.forEach((value, row) => {
    const given = (value ?? {}) as Record<string, unknown>, email = stopAddress(given.email), at = stopTime(given.at, now)
    const said_to = typeof given.said_to === 'string' ? given.said_to.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
    if (!email || !at || !said_to) { unreadable.push({ row, why: !email ? 'address' : !at ? 'day' : 'said_to' }); return }
    const kept = latest.get(email)
    if (!kept || kept.at < at) latest.set(email, { email, at, said_to })
  })
  return { stops: [...latest.values()], unreadable }
}

const text = { type: 'string' }, count = { type: 'integer', minimum: 0 }
const closed = (properties: Record<string, object>, required = Object.keys(properties)) => ({ type: 'object' as const, properties, required, additionalProperties: false })
const mark = { type: 'string', maxLength: 200, description: 'The mark from this tool’s last answer. Leave it out the first time.' }
const stopRow = closed({
  email: { ...text, maxLength: 320 },
  at: { ...text, maxLength: 40, description: 'When the person said it: a day such as 2026-03-31, or a time with its zone. For an old list without days, the day of the list.' },
  said_to: { ...text, maxLength: 200, description: 'Where they said it, in words. Pass it on as you read it.' },
})
const heard = {
  stops: { type: 'array', items: stopRow }, mark: text, more: { type: 'boolean' }, address_unknown: count,
}
/** The two calls. Every tool has them under its own name, `<tool>.stops.read` and `<tool>.stops.take`. */
export const STOP_CALLS = {
  read: {
    title: 'Read who said stop',
    description: 'List the people who said not to write to them, as this tool knows them, since a mark: when and where they said it, to this tool or elsewhere. In the order this tool learned of them, so one that comes late is not missed. address_unknown counts stops kept only as a one-way mark, whose address this tool cannot tell. Read again with the returned mark next time; when more is true, at once.',
    input: closed({ since: mark }, []),
    output: closed(heard),
  },
  take: {
    title: 'Take stops said elsewhere',
    description: 'Give this tool the people who told the company, or another tool, not to write to them. From then on it sends them no letter, also none that is already prepared, approved or queued. Their own bills, receipts, sign-in codes, orders and appointments still go. It only ever adds a stop. The same or an older stop changes nothing, a later one is kept and passed on, and a yes the person gave to this tool after the stop stays and is listed in newer_yes. Works for addresses this tool has never seen. An empty list is fine. Give since as well to get, in the same answer, the stops this tool learned of since that mark, without those you just gave: then one call to each tool is the whole round. When an answer brings a stop that an earlier tool does not have, call that tool once more. If a tool does not answer, keep its mark and repeat later: nothing is lost and nothing counts twice.',
    input: closed({ stops: { type: 'array', maxItems: STOPS_AT_ONCE, items: stopRow }, since: mark }, ['stops']),
    output: closed({ taken: count, already: count, newer_yes: { type: 'array', items: closed({ email: text, yes_at: text }) },
      unreadable: { type: 'array', items: closed({ row: count, why: { enum: ['address', 'day', 'said_to'] } }) }, ...heard }, ['taken', 'already', 'newer_yes', 'unreadable']),
  },
}
/** For the door's own instructions, where an agent reads it before it writes to anybody. */
export const STOP_ROUND = (tool: string, relay: boolean) => relay
  ? `A person who tells any tool of this company to stop gets no more letters from any of them: ${tool} tells the company’s mail relay, and the relay refuses the letter. When somebody says stop to you or to the owner, record it here with ${tool}.stops.take.`
  : `This installation does not send through the company’s mail relay, so stops travel with you. Before letters go out, and at least once each day, call stops.take on every tool of the company that writes to people, ${tool}.stops.take here, with the stops you have and since. When somebody says stop to you or to the owner, take it to all of them at once.`
