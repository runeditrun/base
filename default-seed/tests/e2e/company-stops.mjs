import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prepareBearerWrite, runWithBearer } from '../../../modules/agent-door/native-write.ts'
import { createCompanyStops } from '../../../modules/company-stops/index.ts'
import { emittedRuntime, owner, setupToken } from '../operator-auth/emitted-runtime.mjs'

const relayUrl = 'https://relay.example.test/api/managed-mail/send'
const day = offset => new Date(Date.now() + offset * 86_400_000).toISOString()

/** The company's mail relay at the network edge: it keeps the stops of every tool and refuses a letter to them. */
function playedRelay() {
  const stops = new Map(), sent = [], asked = [], asks = [], refuses = new Set()
  let down = null, garbled = null
  return { stops, sent, asked, asks, refuses, set down(status) { down = status }, set garbled(answer) { garbled = answer },
    async answer(request) {
      const body = await request.json()
      if (request.url === relayUrl) {
        if (body.kind !== 'transactional' && body.kind !== 'auth' && stops.has(body.to)) return Response.json({ error: 'business_mail_recipient_opted_out' }, { status: 403 })
        sent.push(body)
        return Response.json({ messageId: `<${sent.length}@relay.example.test>` }, { status: 202 })
      }
      if (body.emails) asks.push(body.emails.length)
      if (down) return new Response(null, { status: down })
      if (garbled !== null) return Response.json(garbled)
      if (request.url.endsWith('/outside/opt-outs')) {
        for (const { email, at } of body.opt_outs) if (!refuses.has(email) && !(stops.get(email) >= at)) stops.set(email, at)
        return Response.json({ invalid: body.opt_outs.map(({ email }) => email).filter(email => refuses.has(email)) })
      }
      assert.ok(request.url.endsWith('/outside/status'), request.url)
      asked.push(...body.emails)
      const known = body.emails.filter(email => stops.has(email))
      return Response.json({ opted_out: known, opt_outs: known.map(email => ({ email, at: stops.get(email) })) })
    } }
}

/** One of the company's tools: the built Worker, its owner signed in, and the owner's own agent at its door. */
async function tool(relay) {
  const letters = []
  const runtime = await emittedRuntime({ files: true, ...(relay ? { bindings: { MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: relayUrl, MAIL_API_KEY: 'test-only-company-relay' } } : {}),
    async outboundMail(request) {
      if (relay) return relay.answer(request)
      assert.equal(request.url, 'https://api.resend.com/emails')
      letters.push(await request.json())
      return Response.json({ id: randomUUID() })
    } })
  const sent = relay?.sent ?? letters
  const post = async (path, input, cookie) => {
    const response = await runtime.call(path, { method: 'POST', input, cookie })
    return { status: response.status, body: await response.json().catch(() => null), cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  await post('/auth/bootstrap', { token: setupToken, displayName: 'Morgan Ortiz' })
  await post('/auth/magic-link', { email: owner, returnTo: '/app' })
  const link = new URL(sent.at(-1).text.match(/https?:\/\/\S+/)[0]), { cookie } = await post(link.pathname, { token: link.searchParams.get('token') })
  sent.length = 0
  const { body: { key } } = await post('/agents/api/keys', { name: 'Company agent', access: 'work', days: 7 }, cookie)
  const rpc = async (method, params) => (await runtime.call('/mcp', { method: 'POST', headers: { authorization: `Bearer ${key.token}`, 'mcp-protocol-version': '2025-11-25', accept: 'application/json, text/event-stream' },
    input: { jsonrpc: '2.0', id: randomUUID(), method, params } })).json()
  const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result
  const done = async (name, args) => {
    const result = await call(name, args)
    assert.equal(result?.isError, false, JSON.stringify(result))
    return result.structuredContent
  }
  return { runtime, sent, rpc, call,
    instructions: async () => (await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result.instructions,
    read: since => done('base.stops.read', since === undefined ? {} : { since }),
    take: (stops, since) => done('base.stops.take', { stops, ...(since === undefined ? {} : { since }), idempotency_key: randomUUID() }),
    person: async (name, email) => (await post('/api/people', { name, email }, cookie)).body.id,
    says: (id, answer, more = {}) => post(`/api/people/${id}/letters`, { answer, said_to: 'Shop counter', ...more }, cookie),
    mail: (id, kind, about) => post(`/api/people/${id}/messages`, { kind, about, subject: kind === 'bill' ? 'Bill 1042' : 'Spring news', text: 'Hello.' }, cookie),
    get: async path => (await runtime.call(path, { cookie })).json(),
    page: async () => (await runtime.call('/app/people', { cookie })).text(),
    erase: id => post(`/api/people/${id}/erasure`, { confirmation: `erase ${id}` }, cookie),
    async backup() {
      const { body: { id } } = await post('/api/portability/exports', {}, cookie)
      while ((await post(`/api/portability/exports/${id}/advance`, {}, cookie)).body.phase === 'building');
      return (await (await runtime.call(`/api/portability/exports/${id}/download`, { cookie })).text()).trim().split('\n').map(line => JSON.parse(line))
    },
    schedule: async () => (await runtime.mf.getWorker()).scheduled({ cron: '*/10 * * * *' }),
    rows: async () => (await runtime.db.prepare('SELECT place,mark,email,at,said_to,told FROM rer_stops ORDER BY place').all()).results,
    /** No table of the whole store holds these words. */
    async nowhere(words, why) {
      for (const { name } of (await runtime.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()).results) {
        assert.doesNotMatch(JSON.stringify((await runtime.db.prepare(`SELECT * FROM "${name}"`).all()).results), words, `${name} ${why}`)
      }
    },
  }
}
const without = answer => answer.stops.map(({ email, said_to }) => [email, said_to])

/** No relay: the agent carries the list, one call for each tool. */
async function handedOver(shop, news) {
  const pat = await shop.person("Pat O'Brien", "Pat.O'Brien@Example.test"), kim = await news.person('Kim Ito', 'kim@example.test')
  const newsPat = await news.person("Pat O'Brien", "pat.o'brien@example.test")
  assert.match(await shop.instructions(),/stops travel with you.*base\.stops\.take/)
  assert.equal((await shop.says(pat, 'stop')).body.taken, 1)
  assert.equal((await news.says(kim, 'stop', { at: '2026-03-31' })).body.taken, 1)

  const first = await shop.read(), again = await shop.read('0')
  assert.deepEqual([first, without(first), first.more, first.address_unknown], [again, [["pat.o'brien@example.test", 'Shop counter']], false, 0])
  const round = await news.take(first.stops, '')
  assert.deepEqual([round.taken, round.already, round.newer_yes, round.unreadable, without(round)], [1, 0, [], [], [['kim@example.test', 'Shop counter']]], 'one take brings and fetches')
  assert.equal(round.stops[0].at, '2026-03-31T23:59:59.999Z', 'a day alone counts to its end')
  const back = await shop.take(round.stops, first.mark)
  assert.deepEqual([back.taken, back.stops], [1, []])

  // The same list again, in another spelling, changes nothing.
  const before = await news.rows()
  const repeat = await news.take([{ ...first.stops[0], email: "Pat <mailto:PAT.O'BRIEN@example.test>" }], round.mark)
  assert.deepEqual([repeat.taken, repeat.already, repeat.stops, await news.rows()], [0, 1, [], before])
  const odd = await news.take([{ email: 'nobody', at: '2026-01-01', said_to: 'List' }, { email: 'a@example.test', at: '2026-02-30T10:00:00Z', said_to: 'List' }, { email: 'a@example.test', at: '2026-02-28', said_to: ' ' }])
  assert.deepEqual([odd.taken, odd.unreadable], [0, [{ row: 0, why: 'address' }, { row: 1, why: 'day' }, { row: 2, why: 'said_to' }]])

  const held = await news.mail(newsPat, 'letter')
  assert.equal(held.status, 409)
  assert.match(held.body.held[0].message, /^pat\.o'brien@example\.test asked not to be emailed on \d{4}-\d{2}-\d{2} \(Shop counter\)/)
  assert.deepEqual([news.sent.length, (await news.mail(newsPat, 'bill')).status, news.sent.map(mail => mail.subject)], [0, 202, ['Bill 1042']])
  return { pat, first }
}

/** A stop, a later yes, the older stop again, and a new stop. */
async function laterYes(shop, news) {
  const ana = await shop.person('Ana Silva', 'ana@example.test')
  assert.equal((await shop.says(ana, 'stop', { at: day(-3) })).body.taken, 1)
  const older = (await shop.read()).stops.find(stop => stop.email === 'ana@example.test')
  assert.equal((await shop.says(ana, 'yes')).status, 201)
  assert.equal((await shop.mail(ana, 'letter')).status, 202, 'the later yes stays')
  const offer = await shop.mail(ana, 'letter', 'offers')
  assert.deepEqual([offer.status, offer.body.held?.[0].why], [409, 'stopped'], 'a yes to the news opens no other letter')
  assert.equal((await shop.says(ana, 'yes', { about: 'Offers' })).status, 201)
  assert.equal((await shop.mail(ana, 'letter', 'offers')).status, 202)
  const late = await shop.take([older])
  assert.deepEqual([late.taken, late.already, late.newer_yes.map(row => row.email)], [0, 0, ['ana@example.test']])
  assert.equal((await shop.mail(ana, 'letter')).status, 202, 'an older stop does not undo it')
  assert.deepEqual((await shop.read()).stops.filter(stop => stop.email === 'ana@example.test'), [older], 'the yes is not passed on')
  assert.equal((await news.take([older])).taken, 1, 'another tool never had that yes')
  assert.equal((await shop.take([{ email: 'ana@example.test', at: new Date().toISOString(), said_to: 'Phone' }])).taken, 1)
  assert.equal((await shop.mail(ana, 'letter')).status, 409)
}

/** A stop everywhere, a yes to one tool, and a second stop told to the other: the tool with the yes hears that one too. */
async function saidAgain(shop, news) {
  const email = 'tom@example.test', at = new Date().toISOString(), [tom, newsTom] = [await shop.person('Tom Berg', email), await news.person('Tom Berg', email)]
  assert.equal((await shop.says(tom, 'stop', { at: day(-3) })).body.taken, 1)
  const first = await shop.read()
  await news.take(first.stops)
  assert.equal((await news.says(newsTom, 'yes')).status, 201)
  assert.equal((await news.mail(newsTom, 'letter')).status, 202)
  await new Promise(done => setTimeout(done, 5))
  const again = (await shop.says(tom, 'stop', { said_to: 'Phone' })).body
  assert.deepEqual([again.taken, again.already], [1, 0], 'a later stop is kept where one already holds')
  const second = await shop.read(first.mark)
  assert.deepEqual([without(second), second.stops[0].at > at], [[[email, 'Phone']], true])
  assert.equal((await news.take(second.stops)).taken, 1)
  assert.equal((await news.mail(newsTom, 'letter')).status, 409)
  const rows = await shop.rows()
  for (const stops of [second.stops, first.stops.filter(stop => stop.email === email)]) {
    const same = await shop.take(stops)
    assert.deepEqual([same.taken, same.already, await shop.rows()], [0, 1, rows], 'the same or an older stop changes nothing')
  }
}

/** Somebody who never said stop is erased. The stop that comes later holds, and their address is nowhere again. */
async function erasedThenStopped(tool, relay) {
  const email = 'noa.feld@example.test', noa = await tool.person('Noa Feld', email), before = await tool.read()
  assert.equal((await tool.erase(noa)).status, 200)
  await tool.nowhere(/noa\.feld/i, 'still names the erased person')
  assert.deepEqual(await tool.read(), before, 'the mark that is left is no stop')
  const told = [{ email, at: new Date().toISOString(), said_to: 'Phone, Noa Feld' }]
  assert.equal((await tool.take(told)).taken, 1)
  await tool.nowhere(/noa.feld/i, 'has the erased person back after a stop')
  assert.equal((await tool.read()).address_unknown, before.address_unknown + 1)
  assert.equal((await tool.take(told)).already, 1)
  if (relay) assert.equal(relay.stops.has(email), true, 'the relay hears it, although the address is not kept')
  assert.equal((await tool.mail(await tool.person('Noa Feld', email), 'letter')).status, 409)
}

/** An erased person stays unwritten to, here and in an installation restored from the backup. */
async function erasedAndRestored(shop, pat, first) {
  const erased = await shop.erase(pat)
  assert.deepEqual([erased.status, erased.body.receipt.phase], [200, 'complete'])
  await shop.nowhere(/o'brien/i, 'still names the erased person')
  const read = await shop.read()
  assert.deepEqual([read.address_unknown, read.stops.some(stop => stop.email.includes('brien'))], [1, false])
  assert.deepEqual(await shop.read('9999.0123456789ab.abc'), read, 'a mark from before a restore starts over')
  const archive = await shop.backup(), rows = await shop.rows()
  assert.equal((await shop.take(first.stops)).already, 1)
  assert.equal((await shop.take([{ ...first.stops[0], at: new Date().toISOString() }])).taken, 1)
  await shop.nowhere(/o'brien/i, 'has the address back after a later stop')
  const returned = await shop.person('Pat', "pat.o'brien@example.test")
  assert.equal((await shop.mail(returned, 'letter')).status, 409, 'a returning person is still not written to')
  assert.equal((await shop.read()).address_unknown, 0, 'and their stop is named again')
  assert.equal((await shop.says(returned, 'stop')).body.taken, 1)
  assert.equal((await shop.rows()).at(-1).email, "pat.o'brien@example.test", 'what they say once they are back is kept as said')

  const target = await emittedRuntime({ files: true })
  try {
    const signedIn = await target.call('/auth/bootstrap', { method: 'POST', input: { token: setupToken, displayName: 'Morgan Ortiz' } })
    const cookie = signedIn.headers.get('set-cookie').split(';')[0]
    const send = async (path, method, input) => {
      const response = await target.call(`/api/portability/imports${path}`, { method, input, cookie, headers: { origin: target.origin, 'content-type': 'application/json' } }), body = await response.json()
      assert.ok(response.ok, JSON.stringify(body))
      return body
    }
    const [manifest, ...parts] = archive, { contentHash, archiveHash } = parts.pop()
    const { id } = await send('', 'POST', { confirmed: true, manifest })
    for (const part of parts) await send(`/${id}/parts/${part.index}`, 'PUT', part)
    assert.equal((await send(`/${id}/finalize`, 'POST', { contentHash, archiveHash })).phase, 'complete')
    assert.deepEqual((await target.db.prepare('SELECT place,mark,email,at,said_to,told FROM rer_stops ORDER BY place').all()).results, rows)
  } finally { await target.close() }
}

/** With the relay: it hears every stop and is asked before each letter, and its silence is never a yes. */
async function throughTheRelay(relay, shop) {
  const lee = await shop.person('Lee Park', 'lee@example.test'), mia = await shop.person('Mia Rossi', 'mia@example.test')
  assert.equal((await shop.mail(lee, 'letter')).status, 202)
  assert.deepEqual([relay.asked, relay.sent.length], [['lee@example.test'], 1])
  relay.down = 503
  assert.match(await shop.instructions(), /tells the company’s mail relay/, 'a relay that is down still carries the stops')
  assert.equal((await shop.says(lee, 'stop')).body.taken, 1, 'a stop is taken while the relay is down')
  const unknown = await shop.mail(mia, 'letter')
  assert.deepEqual([unknown.status, unknown.body.held[0].why], [409, 'relay'])
  assert.match(unknown.body.held[0].message, /relay did not answer/)
  assert.deepEqual([(await shop.mail(mia, 'bill')).status, relay.sent.length, relay.stops.size], [202, 2, 0])
  const waits = await shop.erase(lee)
  assert.deepEqual([waits.status, waits.body.error], [409, 'stop_not_told'])
  await shop.schedule()
  assert.equal((await shop.rows())[0].told, null)
  assert.match(await shop.page(), /has not taken the stop of 1 person yet/)

  relay.down = null
  await shop.schedule()
  assert.deepEqual([[...relay.stops.keys()], (await shop.rows())[0].told !== null], [['lee@example.test'], true])
  assert.doesNotMatch(await shop.page(), /mail relay/)
  // One address the relay cannot use: the owner sees it, the others get through, and it is tried again.
  const odd = 'ida@odd.example.test', known = email => relay.stops.has(email)
  relay.refuses.add(odd)
  await shop.take([{ email: odd, at: day(-1), said_to: 'Fair' }, { email: 'jon@example.test', at: day(-1), said_to: 'Fair' }])
  assert.deepEqual([known(odd), known('jon@example.test')], [false, true])
  assert.match(await shop.page(), /cannot use these addresses.*ida@odd\.example\.test/s)
  assert.doesNotMatch(await shop.page(), /has not taken|jon@example\.test/)
  relay.refuses.clear()
  relay.garbled = { invalid: ['someone@example.test'] }
  await shop.schedule()
  assert.match(await shop.page(), /cannot use these addresses.*ida@odd\.example\.test/s, 'an answer about somebody else tells nothing')
  relay.garbled = null
  await shop.schedule()
  assert.equal(known(odd), true)
  assert.doesNotMatch(await shop.page(), /mail relay/)
  const heard = relay.stops.get('lee@example.test')
  assert.equal((await shop.says(lee, 'stop')).body.taken, 1)
  assert.ok(relay.stops.get('lee@example.test') > heard, 'the relay hears a later stop too')
  for (const [answer, why] of [[{ opted_out: ['mia at example'] }, 'relay'], [{ opted_out: ['someone@example.test'] }, 'relay'], [{ opted_out: [null] }, 'relay'], [{}, 'relay'], ['', 'relay'],
    [{ opted_out: [], invalid: ['mia@example.test'] }, 'address']]) {
    relay.garbled = answer
    const held = await shop.mail(mia, 'letter')
    assert.deepEqual([held.status, held.body.held?.map(row => row.why)], [409, [why]], `${JSON.stringify(answer)} is no word that nobody stopped`)
    if (why === 'relay') assert.match(held.body.held[0].message, /an answer that cannot be read/)
  }
  relay.garbled = null
  assert.equal((await shop.mail(mia, 'letter')).status, 202)
  // Mia tells another tool, which tells the relay. Her earlier yes here does not outlast it; a later one stays, and the relay still refuses.
  assert.equal((await shop.says(mia, 'yes')).status, 201)
  relay.stops.set('mia@example.test', new Date().toISOString())
  const learned = await shop.mail(mia, 'letter')
  assert.deepEqual([learned.status, learned.body.held[0].said_to], [409, 'The company’s mail relay'])
  await shop.says(mia, 'yes')
  const later = await shop.mail(mia, 'letter')
  assert.equal(later.status, 409)
  assert.match(later.body.held[0].message, /Their yes to Base on .* stays, but the relay does not lift a stop/)
  assert.deepEqual([(await shop.mail(mia, 'bill')).status, relay.sent.filter(mail => mail.to === 'mia@example.test').map(mail => mail.subject)], [202, ['Bill 1042', 'Spring news', 'Bill 1042']])
  const gone = await shop.erase(lee)
  assert.deepEqual([gone.status, gone.body.stop_not_told, known('lee@example.test')], [200, undefined, true])
  // A refused key, or an address the relay cannot use, gets no better by waiting: the erasure goes on and says so.
  for (const [email, fail, why] of [['uma@example.test', () => { relay.down = 401 }, /refused this tool’s key/], ['ole@odd.example.test', () => relay.refuses.add('ole@odd.example.test'), /cannot use their address/]]) {
    const id = await shop.person('Uma Ole', email), stop = { email, at: day(-1), said_to: 'Fair' }
    fail()
    assert.equal((await shop.take([stop])).taken, 1)
    const erased = await shop.erase(id)
    assert.deepEqual([erased.status, erased.body.receipt.phase, known(email)], [200, 'complete', false])
    assert.match(erased.body.stop_not_told, why)
    assert.match(await shop.page(), /does not know the stop of 1 person whose record was erased/)
    relay.down = null; relay.refuses.clear()
    assert.equal((await shop.take([stop])).already, 1)
    assert.equal(known(email), true, 'the relay hears it when somebody gives it again')
    assert.doesNotMatch(await shop.page(), /mail relay/)
  }
}

/** Deployed with relay settings no call can go out with: the agent is told to carry the stops, and a new one does not count as told. */
async function neverCarried(tool, relay) {
  await tool.runtime.redeploy(undefined, { MAIL_RELAY_URL: relayUrl.replace('https:', 'http:') })
  assert.match(await tool.instructions(), /stops travel with you.*base\.stops\.take/)
  assert.equal((await tool.take([{ email: 'eve@example.test', at: day(-1), said_to: 'Fair' }])).taken, 1)
  assert.deepEqual([(await tool.rows()).at(-1).told, relay.stops.has('eve@example.test')], [null, false])
}

/** 2,500 people on the app's list: the Worker says in one request who of them gets no letter. */
async function everybody(tool, relay) {
  await tool.runtime.db.prepare(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<2499)
    INSERT INTO people(id,name,email,created_at) SELECT 'member-'||i,'Member '||i,'member-'||i||'@example.test',? FROM n`).bind(day(-9)).run()
  const held = async query => {
    const { people, held } = await tool.get(`/api/people/letters${query}`)
    return [people, held.length, [...new Set(held.map(row => row.why))], relay.asks.splice(0)]
  }
  await tool.says('member-3', 'stop', { at: day(-3) })
  await tool.says('member-4', 'stop', { at: day(-3) })
  await tool.says('member-4', 'yes')
  relay.stops.set('member-2400@example.test', day(-2))
  assert.deepEqual(await held('?relay=no'), [2500, 1, ['stopped'], []], 'what the app knows alone')
  assert.deepEqual(await held('?relay=no&about=offers'), [2500, 2, ['stopped'], []])
  assert.deepEqual(await held(''), [2500, 3, ['stopped'], [1000, 1000, 499]], 'and with the relay, which lifts no stop')
  relay.down = 503
  assert.deepEqual(await held(''), [2500, 2500, ['stopped', 'relay'], [1000]])
  relay.down = null
  assert.deepEqual(await held(''), [2500, 3, ['stopped'], [1000, 1000, 498]])
}

/** The module as a tool with other needs takes it, over the app's own database and with a relay at the network edge. */
async function otherTools({ runtime: { db } }, relay) {
  const fetched = globalThis.fetch
  globalThis.fetch = (url, init) => new URL(url).host === new URL(relayUrl).host ? relay.answer(new Request(url, init)) : fetched(url, init)
  const make = options => createCompanyStops({ db, tool: 'base', name: 'Base', letter: mail => mail.to, ...options })
  const relayed = { relay: { MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: relayUrl, MAIL_API_KEY: 'test-only-company-relay' } }
  try {
    await newsletter(relay, options => make({ ...relayed, ...options }))
    await wroteAgain(relay, make, relayed)
    await ownRecords(db, relay, make, relayed)
    await oneBatch(db, make)
  } finally { globalThis.fetch = fetched }
}

/** A tool that keeps salted digests of its own: they hold a letter, count as unknown, and an address erased there does not come back. */
async function ownRecords(db, relay, make, relayed) {
  const undated = 'una@example.test', dated = 'dan@example.test', erased = 'era.gone@example.test', own = {
    find: async emails => new Map(emails.flatMap(email => email === undated ? [[email, { stop: { said_to: 'Old list' } }]]
      : email === dated ? [[email, { stop: { at: day(-5).slice(0, 10) + 'T12:00:00Z', said_to: 'Old form' } }]] : email === erased ? [[email, { erased: true }]] : [])),
    unknown: async () => 2,
  }
  const plain = make({}), stops = make({ own, yes: async emails => new Map(emails.filter(email => email !== erased).map(email => [email, day(-2)])), ...relayed })
  const start = await plain.read(), counted = await stops.read()
  assert.deepEqual({ ...counted, address_unknown: counted.address_unknown - 2 }, start)
  assert.equal((await stops.read(start.mark)).address_unknown, 0, 'counted once, from the start')
  const [held] = await stops.check({ to: [undated, dated] }, { relay: false })
  assert.deepEqual([held.email, held.at, held.message], [undated, undefined, `${undated} asked not to be emailed (Old list). The letter was not sent.`], 'no yes outlasts a stop without a day; one with a day it does')
  const given = [undated, dated, erased].map(email => ({ email, at: day(-6), said_to: 'Fair' })), all = make({ own, ...relayed })
  assert.deepEqual([(await all.check({ to: [undated, dated, erased] }, { relay: false })).map(({ email }) => email), await all.take(given)],
    [[undated, dated], { taken: 2, already: 1, newer_yes: [], unreadable: [] }])
  const heard = await plain.read(start.mark)
  assert.deepEqual([heard.stops.map(({ email }) => email), heard.address_unknown, given.every(({ email }) => relay.stops.has(email))], [[undated, dated], 1, true], 'the other tools and the relay hear of them')
  assert.doesNotMatch(JSON.stringify((await db.prepare('SELECT * FROM rer_stops').all()).results), /era\.gone/)
  assert.equal((await plain.check({ to: [erased] })).length, 1)
}

/** The tool's own statements and the check that the caller still may are one batch with the stop: together or not at all. */
async function oneBatch(db, make) {
  await db.prepare('CREATE TABLE test_calls(email TEXT, yes_at TEXT, by TEXT)').run()
  const { tools, take } = make({
    async record(stops, caller) {
      return {
        before: caller?.door ? [prepareBearerWrite(caller, "SELECT json_extract('[]','$[this access has ended') WHERE NOT")] : [],
        after: stops.map(({ email, erased, yes_at }) => db.prepare('INSERT INTO test_calls SELECT ?,?,? WHERE changes()=1').bind(erased ? null : email, yes_at ?? null, caller?.desk ?? caller?.person.id ?? null)),
      }
    },
  })
  const saved = async () => [(await db.prepare("SELECT email FROM rer_stops WHERE email LIKE '%@batch.example.test'").all()).results.map(row => row.email), (await db.prepare('SELECT by FROM test_calls').all()).results.map(row => row.by)]
  const [, tool] = tools({ clauses: [], allow() {} }), exp = Math.floor(Date.now() / 1000) + 600
  const token = { issuer: 'https://issuer.example.test', origin: 'https://desk.example.test', installation: 'one', business: 'two', subject: 'pat', tokenId: 'three', exp }
  const call = email => runWithBearer({ admission: { businessAuthority: token, seq: 1 } }, { source: 'business' }, tool, { stops: [{ email, at: day(-1), said_to: 'Fair' }] },
    { db, now: () => Date.now(), door: 'mcp', person: { id: 'pat' } })
  await take([{ email: 'a@batch.example.test', at: day(-1), said_to: 'Fair' }], undefined, { desk: 'front' })
  assert.equal((await call('b@batch.example.test')).result.taken, 1)
  const before = await saved()
  assert.deepEqual(before, [['a@batch.example.test', 'b@batch.example.test'], ['front', 'pat']])
  await db.prepare('INSERT INTO agent_door_access_revocations(issuer,origin,business,installation_id,token_id,token_exp) VALUES(?,?,?,?,?,?)').bind(token.issuer, token.origin, token.business, token.installation, token.tokenId, exp).run()
  await assert.rejects(call('c@batch.example.test'), /this access has ended/)
  assert.deepEqual(await saved(), before, 'access that ended while the call ran stores nothing')
  await db.prepare('DROP TABLE test_calls').run()
  await assert.rejects(take([{ email: 'd@batch.example.test', at: day(-1), said_to: 'Fair' }]), /test_calls/)
  assert.equal(await db.prepare("SELECT count(*) AS n FROM rer_stops WHERE email LIKE '%@batch.example.test'").first('n'), 2, 'nor does a statement of the tool that fails')
}

/** Somebody said stop and wrote to the company after it: the answer to them may go, and a stop after their message holds it. */
async function wroteAgain(relay, make, relayed) {
  const email = 'ivo@example.test', wrote = day(-2), yes = async (emails, mail) => new Map(mail?.answers ? emails.map(one => [one, mail.answers]) : [])
  const answer = { to: [email], answers: wrote }, alone = make({ yes }), behind = make({ yes, ...relayed })
  await alone.take([{ email, at: day(-3), said_to: 'Fair' }])
  assert.deepEqual([(await alone.check(answer)).length, (await alone.check({ to: [email] })).length, (await make({}).check(answer)).length], [0, 1, 1])
  const again = day(-1)
  relay.stops.set(email, again)
  assert.deepEqual((await behind.check(answer)).map(({ why, at }) => [why, at]), [['stopped', again]], 'the day of the latest stop, which only the relay knew')
  assert.equal((await alone.check(answer)).length, 1)
}

/** A newsletter to 2,500 people, one letter each: the relay is asked for the list and not for each letter. The tool keeps no yes. */
async function newsletter(relay, make) {
  const minute = 60_000, list = Array.from({ length: 2500 }, (_, index) => `reader-${index}@example.test`), asks = () => relay.asks.splice(0)
  let passed = 0
  const stops = make({ now: () => Date.now() + passed })
  const letters = async people => {
    const held = []
    for (let from = 0; from < people.length; from += 50) held.push(...(await Promise.all(people.slice(from, from + 50).map(email => stops.check({ to: [email] })))).flat())
    return held.map(({ email, why }) => `${email} ${why}`)
  }
  relay.stops.set(list[7], day(-2)); relay.stops.set(list[2400], day(-2))
  assert.equal(await stops.ahead(list), null)
  assert.deepEqual([await letters(list.slice(0, 1200)), asks()], [[`${list[7]} stopped`], [1000, 1000, 500]], 'three calls for 2,500 people')
  // Said here in between: it counts at once. Said elsewhere: when the answer is 15 minutes old, the rest of the list is asked again.
  await stops.take([{ email: list[1300], at: new Date().toISOString(), said_to: 'Phone' }])
  relay.stops.set(list[2000], day(0))
  passed = 16 * minute
  assert.deepEqual([await letters(list.slice(1200)), asks()], [[1300, 2000, 2400].map(index => `${list[index]} stopped`), [1000, 300]])
  // Down: one call tells so, and every letter waits. Back: they go.
  relay.down = 503
  assert.deepEqual([await stops.ahead(list), asks()], [{ problem: 'unreachable' }, [1000]])
  assert.deepEqual([(await letters(list.slice(0, 200))).filter(row => row.endsWith(' relay')).length, asks()], [199, []])
  relay.down = null
  passed += 2 * minute
  assert.deepEqual([await letters(list.slice(0, 200)), asks()], [[`${list[7]} stopped`], [1000]])
}

export async function companyStops() {
  const relay = playedRelay(), listed = playedRelay(), tools = await Promise.all([tool(), tool(), tool(relay), tool(listed)])
  try {
    const [shop, news, relayed, large] = tools
    await Promise.all([throughTheRelay(relay, relayed).then(() => erasedThenStopped(relayed, relay)).then(() => neverCarried(relayed, relay)), everybody(large, listed).then(() => otherTools(large, listed)), (async () => {
      const { pat, first } = await handedOver(shop, news)
      await laterYes(shop, news)
      await saidAgain(shop, news)
      await erasedAndRestored(shop, pat, first)
      await erasedThenStopped(shop)
    })()])
    return true
  } finally { await Promise.all(tools.map(({ runtime }) => runtime.close())) }
}
