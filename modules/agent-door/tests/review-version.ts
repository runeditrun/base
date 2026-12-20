import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { checkAgentArtifacts, reviewedSnapshot, reviewGuard, type ReviewSnapshot } from '../index.ts'
import { pennyAgentArtifacts } from '../adoption/penny/penny-map.ts'
import { personAgentArtifacts } from '../../../default-seed/src/agent-door/erasure.ts'

const require = createRequire(new URL('../../../default-seed/package.json', import.meta.url))
const { build } = require('esbuild')
const { Response: EdgeResponse } = require('miniflare')
const origin = 'https://synthetic.invalid'
const now = '2026-11-02T00:00:00.000Z'

// Only network edges are fixtures. The bundled door, policy, person
// lookup, review writes, events and native mutation all use the upgraded D1.
export async function reviewProof() {
 const bundle = await build({ entryPoints: [fileURLToPath(new URL('./review-worker.ts', import.meta.url))],
  bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', external: ['node:*'] })
 let read = async () => 'updated'
 let active = async () => true
 const worker = {
  script: bundle.outputFiles[0].text, compatibilityFlags: ['nodejs_compat'],
  async outboundService(request: Request) {
   if (request.url === 'https://edge.invalid/session') {
    const id = request.headers.get('x-synthetic-person')
    return EdgeResponse.json(id ? { operator: { id } } : null)
   }
   if (request.url.startsWith('https://edge.invalid/active/')) return new EdgeResponse(null, { status: await active() ? 200 : 403 })
   assert.equal(request.url, 'https://edge.invalid/read')
   return new EdgeResponse(await read())
  },
 }
 async function run(mf: { dispatchFetch(url: string, init: RequestInit): Promise<Response> }, db: D1Database) {
  await checkAgentArtifacts(db, personAgentArtifacts)
  await checkAgentArtifacts(db, pennyAgentArtifacts)
  for (const id of ['owner', 'peer', 'other']) await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
   VALUES(?,?,?,?,'active',1)`).bind(id, id + '@synthetic.invalid', id, id === 'owner' ? 'owner' : 'member').run()
  await db.prepare('CREATE TABLE items(id INTEGER PRIMARY KEY, review TEXT, decision TEXT, revision INTEGER, value TEXT)').run()
  await db.prepare("CREATE TABLE receipts(revision INTEGER PRIMARY KEY, value TEXT CHECK(value <> 'fail'))").run()
  await db.prepare('CREATE TABLE callbacks(id TEXT PRIMARY KEY)').run()

  async function request(path: string, method = 'GET', person = 'owner', body?: object, headers = {}) {
   const response = await mf.dispatchFetch(origin + path, { method,
    headers: { origin, 'x-synthetic-person': person, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body) })
   return { status: response.status, body: await response.json() as any }
  }
  const policy = (await request('/agents/api/policy')).body.document
  policy.rules.unshift({ id: 'review', class: 'standard', do: 'review' })
  policy.reviewers = ['sponsor', 'person:peer']
  assert.equal((await request('/agents/api/policy', 'PUT', 'owner', { document: policy })).status, 200)
  const created = (await request('/create', 'POST')).body
  assert.equal(created.outcome, 'done', JSON.stringify(created))
  assert.equal(created.decision.disposition, 'review')
  const { id } = created.review, decision = created.decision.id
  const list = async () => (await request('/agents/api/reviews')).body.reviews.find((review: ReviewSnapshot) => review.id === id)
  const snapshot = () => reviewedSnapshot(db, id, decision)
  const stored = () => db.prepare('SELECT * FROM agent_door_reviews WHERE id=?').bind(id).first()
  const mark = (action: string, person = 'owner', headers = {}) => request('/agents/api/reviews/' + id + '/' + action, 'POST', person, {}, headers)
  const refresh = () => request('/refresh', 'POST')
  const native = async () => (await db.batch<{ revision: number; value: string }>([
   db.prepare('SELECT * FROM items'), db.prepare('SELECT * FROM receipts ORDER BY revision'),
  ])).map(result => result.results)
  const before = await native()
  assert.equal((await list()).version, 0)
  assert.equal(await snapshot(), null)
  assert.equal((await refresh()).body.code, 'not_reviewed')
  assert.equal((await mark('reviewed', '')).status, 401)
  assert.equal((await mark('flag', 'other')).status, 403)
  assert.equal((await mark('flag', 'owner', { origin: 'https://other.invalid' })).status, 403)
  assert.equal((await mark('reviewed', 'owner', { authorization: 'denied' })).status, 403)
  const first = (await mark('reviewed')).body.review
  assert.deepEqual(first, await list())
  assert.equal(first.marked_at, now)
  const initial = await snapshot()
  assert.ok(initial)
  assert.deepEqual(initial, { id, decision_id: decision, marked_by: 'owner', version: 1 })
  const replay = (await request('/create', 'POST')).body
  assert.deepEqual(replay.review, { id })
  assert.notEqual(replay.decision.id, decision)
  assert.equal(await reviewedSnapshot(db, id, replay.decision.id), null)
  assert.deepEqual(await snapshot(), initial)
  const matches = async (value: ReviewSnapshot) => {
   const guard = reviewGuard(value)
   return db.prepare('SELECT ' + guard.sql + ' AS ok').bind(...guard.bindings).first('ok')
  }
  assert.equal(await matches(initial), 1)
  for (const patch of [{ id: 'prior' }, { decision_id: 'synthetic-decision' }, { marked_by: 'peer' }, { version: 0 }]) {
   assert.equal(await matches({ ...initial, ...patch }), 0)
  }

  // The external read is in flight. State, both IDs, actor and clock will be
  // identical when it completes. The review never belonged to a relay feed.
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<string>()
  read = () => { entered.resolve(); return resume.promise }
  const pending = refresh()
  try {
   await Promise.race([entered.promise, pending.then(result => assert.fail(JSON.stringify(result)))])
   const flag = (await mark('flag', 'peer')).body.review
   assert.deepEqual([flag.id, flag.decision_id, flag.version, flag.state, flag.marked_by, flag.marked_at],
    [id, decision, 2, 'flagged', 'peer', now])
   assert.equal(await snapshot(), null)
   assert.equal(await matches({ ...initial, version: 2, marked_by: 'peer' }), 0)
   assert.deepEqual((await mark('reviewed')).body.review, { ...first, version: 3 })
  } finally { resume.resolve('stale') }
  assert.deepEqual(await pending, { status: 409, body: { changes: 0 } })
  assert.deepEqual(await native(), before)
  assert.equal(await matches(initial), 0)
  assert.equal(await db.prepare('SELECT sequence FROM agent_door_relay WHERE decision_id=?').bind(decision).first(), null)
  // Undo has read v3 and is checking current authority. A same-state,
  // same-person mark wins before undo tries to reserve the review.
  const checking = Promise.withResolvers<void>(), allow = Promise.withResolvers<boolean>()
  active = () => { checking.resolve(); return allow.promise }
  const undo = mark('undo')
  try {
   await Promise.race([checking.promise, undo.then(result => assert.fail(JSON.stringify(result)))])
   assert.deepEqual((await mark('reviewed')).body.review, { ...first, version: 4 })
  } finally { allow.resolve(true) }
  assert.deepEqual(await undo, { status: 409, body: { code: 'review_conflict' } })
  assert.deepEqual(await native(), before)

  // A constraint on the last write rolls the first one back. Two native
  // writers then read the same snapshot and item revision before either wins.
  read = async () => 'fail'
  const failed = await refresh()
  assert.equal(failed.status, 500)
  assert.match(failed.body.error, /CHECK constraint failed/i)
  assert.deepEqual(await native(), before)
  const both = Promise.withResolvers<void>()
  let count = 0
  read = async () => {
   const value = String(++count)
   if (count === 2) both.resolve()
   await both.promise
   return value
  }
  const contender = () => refresh().finally(() => both.resolve())
  const raced = await Promise.all([contender(), contender()])
  assert.equal(count, 2)
  assert.deepEqual(raced.map(r => r.status).sort(), [200, 409])
  const [[item], receipts] = await native()
  assert.equal(item.revision, 1)
  assert.deepEqual(receipts, [{ revision: 1, value: item.value }])
  assert.equal((await snapshot())?.version, 4, 'the guard does not consume a mark')

  // Roll back the mark, including the relay trigger, if flag retention fails.
  const history = async () => (await db.batch(['agent_door_reviews', 'agent_door_relay', 'agent_door_events', 'callbacks']
   .map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid')))).map(result => result.results)
  const old = await history()
  await db.prepare("CREATE TRIGGER refuse_event BEFORE INSERT ON agent_door_events BEGIN SELECT RAISE(ABORT,'event rejected'); END").run()
  const rejected = await request('/agents/api/reviews/prior/flag', 'POST')
  assert.equal(rejected.status, 500)
  assert.match(rejected.body.error, /event rejected/)
  assert.deepEqual(await history(), old)
  await db.prepare('DROP TRIGGER refuse_event').run()
  const prior = (await request('/agents/api/reviews/prior/flag', 'POST')).body.review
  assert.equal(prior.version, 1)
  assert.equal(prior.decision_id, 'synthetic-decision')
  assert.equal(prior.state, 'flagged')

  // Concurrent requests can serialize or conflict. Only committed transitions
  // own a version and only committed flags may leave an event or callback.
  const attempts = await Promise.all(['owner', 'peer', 'owner', 'peer'].map(person => mark('flag', person)))
  const won = attempts.filter(answer => answer.status === 200).map(answer => answer.body.review)
   .sort((a, b) => a.version - b.version)
  assert.ok(won.length)
  for (const answer of attempts.filter(answer => answer.status !== 200)) assert.deepEqual(answer, { status: 409, body: { code: 'review_conflict' } })
  assert.deepEqual(won.map(row => row.version), won.map((_, i) => 5 + i))
  assert.deepEqual(await list(), won.at(-1))
  const flags = await db.prepare(`SELECT json_extract(event,'$.actor.person.id') AS person FROM agent_door_events
   WHERE json_extract(event,'$.decision_id')=? ORDER BY sequence`).bind(decision).all()
  assert.deepEqual(flags.results.map(row => row.person), ['peer', ...won.map(row => row.marked_by)])
  assert.deepEqual((await db.prepare('SELECT id FROM callbacks ORDER BY id').all()).results,
   (await db.prepare('SELECT id FROM agent_door_events ORDER BY id').all()).results)
  const stable = await stored()
  assert.equal((await mark('undo', 'peer')).body.code, 'owner_only')
  assert.deepEqual(await stored(), stable)
  const undone = (await mark('undo')).body.review
  assert.equal(undone.state, 'undone')
  assert.equal(undone.version, 5 + won.length)
  assert.deepEqual((await mark('undo')).body.review, undone)
  assert.equal((await mark('reviewed')).body.code, 'review_closed')
  assert.equal(await snapshot(), null)
  assert.deepEqual((await native())[0], [])

  // A retained review cannot satisfy a new requirement for approval.
  policy.rules[0] = { id: 'hold', class: 'standard', do: 'approval', approver: ['sponsor'], wait: 'P1D' }
  assert.equal((await request('/agents/api/policy', 'PUT', 'owner', { document: policy })).status, 200)
  assert.equal((await request('/create', 'POST')).body.code, 'approval_required')
  assert.deepEqual(await list(), undone)
  assert.deepEqual((await native())[0], [])
 }
 return { worker, run }
}
