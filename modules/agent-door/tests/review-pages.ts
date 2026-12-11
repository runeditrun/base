import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { runtime } from './runtime.mjs'
import { heldPolicy } from '../conformance/crypto.mjs'
import { reviewPages } from '../conformance/review-pages.mjs'

export async function checkReviewPages(r: Awaited<ReturnType<typeof runtime>>) {
 assert.equal((await r.adopt(heldPolicy())).status, 200)
 const review = async () => {
  const call = await r.tool('records.list', {})
  const opened = call.result._meta?.['com.runeditrun/review']
  assert.ok(opened?.id, JSON.stringify(call.result._meta))
  return { review: opened.id, decision: call.result._meta['com.runeditrun/decision'].id }
 }
 const insert = (saved: string) => r.db.prepare("INSERT INTO agent_door_reviews(id,state,saved) VALUES(?,'open',?)").bind(randomUUID(), saved).run()
 const earliest = await review()
 const { saved } = await r.db.prepare('SELECT saved FROM agent_door_reviews WHERE id=?').bind(earliest.review).first<{ saved: string }>()
 const own = JSON.parse(saved), foreign = JSON.stringify({ ...own, principal: { ...own.principal, person: { ...own.principal.person, id: 'synthetic-other-person' } } })
 // Stored oldest to newest: the earliest real review, 30 more of this person's, a full window of
 // another person's that this person may not see, 199 more of this person's, then the latest real review.
 for (let i = 0; i < 30; i++) await insert(saved)
 for (let i = 0; i < 200; i++) await insert(foreign)
 for (let i = 0; i < 199; i++) await insert(saved)
 const latest = await review()

 const newest = await r.fetch('/agents/api/reviews', { headers: { cookie: r.c.person.cookie } })
 const body = await newest.json()
 assert.deepEqual(Object.keys(body), ['reviews'])
 assert.equal(body.reviews.length, 200)
 assert.equal(body.reviews[0].id, latest.review)
 const next = /^<(\/agents\/api\/reviews\?after=\d+)>; rel="next"$/.exec(newest.headers.get('link') ?? '')
 assert.ok(next)

 const points: [string, boolean][] = []
 const c = {
  personRequest: (path: string) => r.fetch(path, { headers: { cookie: r.c.person.cookie } }),
  request: (path: string) => r.fetch(path),
  add: (id: string, ok: boolean) => { points.push([id, ok]) },
 }
 const intermediate = await c.personRequest(next[1])
 assert.deepEqual(await intermediate.json(), { reviews: [] })
 assert.match(intermediate.headers.get('link') ?? '', /^<\/agents\/api\/reviews\?after=\d+>; rel="next"$/)
 const all = await reviewPages(c, { verify: true })
 assert.ok(points.length >= 4 && points.every(([, ok]) => ok), JSON.stringify(points))
 assert.equal(all.length, 231)
 assert.equal(all[0].id, latest.review)
 assert.equal(all.at(-1).id, earliest.review)
 assert.equal(all.at(-1).decision_id, earliest.decision)
 assert.equal(all[0].decision_id, latest.decision)
 const foreignIds = new Set((await r.db.prepare("SELECT id FROM agent_door_reviews WHERE json_extract(saved,'$.principal.person.id')='synthetic-other-person'").all<{ id: string }>()).results.map(row => row.id))
 assert.equal(foreignIds.size, 200)
 assert.ok(all.every(row => !foreignIds.has(row.id)))

 for (const cursor of ['0', '-1', 'abc', '1.5', '99999999999999999']) {
  const refused = await r.fetch(`/agents/api/reviews?after=${cursor}`, { headers: { cookie: r.c.person.cookie } })
  assert.equal(refused.status, 400, cursor)
  assert.deepEqual(await refused.json(), { code: 'invalid_arguments' })
 }
 const unsigned = await r.fetch('/agents/api/reviews?after=2')
 assert.equal(unsigned.status, 401)
 assert.deepEqual(await unsigned.json(), { code: 'unauthenticated' })
}
