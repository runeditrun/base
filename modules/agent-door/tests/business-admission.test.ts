import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { autonomousPolicy, canonical } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'
import { proveGrantDiscovery } from './grant-discovery.mjs'
import { proveSavedAuthority } from './saved-authority.mjs'
import { proveLongApproval } from './long-approval.mjs'
import { proveStages } from './stages.mjs'
import { proveArgumentAnswers } from './argument-answers.mjs'
import { proveHeldPayload } from './held-payload.mjs'
import { proveAccessRevocation } from './access-revocation.mjs'
import { proveFixedRead, proveReadAuthority } from './read-authority.mjs'
import { provePairedDelivery } from './paired-delivery.mjs'
import { proveIndependentItems } from './independent-items.mjs'
import { proveOwnAi } from './own-ai.mjs'
import { proveBusinessLimits } from './business-limits.mjs'
import { decide } from '../policy/decide.ts'

test('a Business token is refused before a policy envelope binds the Business, and a missing settings row stops Business authority', async t => {
 const local = await runtime({ paired: false, queueContext: true })
 t.after(() => local.close())
 const token = { token: local.localToken }
 const read = () => local.tool('records.list', {}, token)
 const first = (await read()).result
 assert.equal(first.isError, false, first._meta?.['com.runeditrun/error']?.code)
 assert.equal((await read()).result.isError, false, 'no repeat approval')
 const write = (value: string) => local.tool('records.write', { id: 'standing-operation', value, idempotency_key: value }, token)
 for (const value of ['created', 'updated']) assert.equal((await write(value)).result.isError, false)
 assert.deepEqual(await local.db.prepare('SELECT value,version FROM test_records WHERE id=?').bind('standing-operation').first(), { value: 'updated', version: 2 })
 const policy = (await local.person('/agents/api/policy')).body.document
 for (const cls of ['money', 'gated'] as const) {
   const decision = decide({ document: policy, revision: 0, usageToday: () => 0, call: {
     seed: 'test', agent: 'local', specialist: null, classes: [{ class: cls, facts: { measure: 1 } }],
   } })
   assert.equal(decision.result, 'approval')
   assert.deepEqual(decision.approvers, ['role:owner'])
 }
 await proveIndependentItems(local, policy)
 const blocked = { ...policy, rules: [{ id: 'company-block', class: '*', do: 'blocked' }], spend: { none: true } }
 const updated = await local.fetch('/agents/api/policy', { method: 'PUT', headers: { cookie: local.c.person.cookie, origin: local.c.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document: blocked }) })
 assert.equal(updated.status, 200)
 const refused = (await read()).result
 assert.equal(refused.isError, true, 'the company policy overrides the local default')
 const answer = JSON.parse(refused.content[0].text)
 assert.equal(answer.code, 'policy_blocked')
 assert.ok(typeof answer.message === 'string' && answer.message.length && typeof answer.next === 'string' && answer.next.length, 'a refused call says what happened and what the agent can do next')
 assert.equal((await write('blocked')).result.isError, true)
 assert.equal((await local.db.prepare('SELECT version FROM test_records WHERE id=?').bind('standing-operation').first()).version, 2)

 const r = await runtime({ localDiscoveryScope: 'records:write' })
 t.after(() => r.close())
 const listed = () => r.mcp('tools/list')
 const pull = async () => {
  const iat = Math.floor(r.c.now / 1000), { issuer, installationId } = r.c.signer
  const signed = await r.sign('rer-agent-decisions+jwt', { v: 1, iss: issuer, aud: r.c.origin, sub: installationId, business: r.c.business, after: 0, limit: 200, iat, exp: iat + 60, jti: randomUUID() })
  const response = await r.post('/api/rer/agent-decisions', { pull: signed })
  await response.body?.cancel()
  return response.status
 }
 // Paired settings, signed token, but no envelope yet: nothing to compare the token's business claim with.
 const unbound = await listed()
 assert.equal(unbound.status, 401)
 assert.match(unbound.headers.get('www-authenticate') ?? '', /resource_metadata=/)
 // Both signatures are valid. A first delivery for another Business must
 // leave the installation available for its configured Business.
 const configured = r.c.business
 r.c.business = 'synthetic-other'
 assert.equal((await r.adopt()).status, 409)
 assert.equal((await listed()).status, 401)
 r.c.business = configured
 assert.equal((await r.adopt(null)).status, 200)
 const bound = await listed()
 assert.equal(bound.status, 200)
 assert.deepEqual(bound.result.tools, [])
 assert.equal(await pull(), 200)
 await provePairedDelivery(t, r)

 // The revision signs the integer. Only an exact representation of it
 // can be saved locally or delivered in the separately signed envelope.
 const limited = (amount: unknown) => ({ ...blocked, rules: [
   { id: 'daily', class: 'money', seed: 'synthetic', do: 'blocked', max_per_day: { amount, currency: 'USD' } },
   ...blocked.rules,
 ] })
 const put = (body: string) => local.fetch('/agents/api/policy', { method: 'PUT', body,
   headers: { cookie: local.c.person.cookie, origin: local.c.origin, 'content-type': 'application/json' } })
 const daily = (token: string) => limited(JSON.rawJSON(token))
 const saveLimit = (token: string) => JSON.stringify({ document: daily(token) })
 const deliver = (token: string) => r.adopt(limited(25), { document: daily(token) })
 const rounded = '24.9999999999999999'
 assert.equal((await put(saveLimit(rounded))).status, 400)
 assert.equal((await put(saveLimit('25').replace('"amount"', '"amou\\u006et":24,"amount"'))).status, 400)
 const refusedLimit = await deliver(rounded)
 assert.equal(refusedLimit.body.code, 'policy_document_invalid')
 assert.equal(refusedLimit.receipt, null)
 assert.equal((await put(saveLimit('250e-1'))).status, 200)
 assert.equal((await deliver('250e-1')).status, 200)
 assert.equal((await r.adopt()).status, 200)
 // The tool moved to its own domain. Both saved documents name its first
 // address until the Business signs for the new one, in either order.
 const former = 'https://synthetic-former.invalid'
 await r.db.batch(['agent_door_state SET envelope=json_set(envelope', 'bs_settings SET document=json_set(document']
   .map(row => r.db.prepare(`UPDATE ${row},'$.aud',?)`).bind(former)))
 assert.equal((await listed()).status, 401)
 for (const claims of [{ aud: former }, { aud: 'https://synthetic-another.invalid' }, { sub: 'synthetic-another' }])
   assert.equal((await r.adopt(autonomousPolicy(), claims)).status, 400)
 assert.equal((await r.adopt(autonomousPolicy(), { seq: r.c.seq - 1 })).status, 409)
 assert.equal((await listed()).status, 401)
 assert.equal((await r.adopt()).status, 200, 'the next signed policy reaches a tool that moved')
 assert.equal((await listed()).status, 200)
 assert.equal((await r.settings({ detached: true })).status, 200)
 assert.equal((await listed()).status, 401, 'Stop reaches a tool that moved')
 assert.equal((await r.adopt()).status, 200)
 assert.equal((await listed()).status, 401)
 // Stop is final. Reopen the row for the independent cases below.
 await r.db.prepare('UPDATE bs_settings SET stopped=0').run()
 assert.equal((await r.settings()).status, 200)
 // An access grant can arrive before the signed envelope. It cannot
 // install policy, reveal the tool list or consume the mutation key.
 const review = { ...autonomousPolicy(), rules: [{ id: 'owner', class: '*', do: 'review' }], reviewers: ['sponsor'] }
 const required = { seq: r.c.seq + 1, revision: r.c.revision + 1, installation_id: r.c.signer.installationId,
   catalogue: review.catalogue, document_sha256: createHash('sha256').update(canonical(review)).digest('hex') }
 const ahead = { token: await r.token({ seed: 'synthetic', client_id: 'rer-business', policy: required }) }
 const save = () => r.tool('records.write', { id: 'draft', value: 'ready', idempotency_key: 'draft' }, ahead)
 for (const answer of [await r.mcp('tools/list', {}, ahead), await save()]) {
   assert.equal(answer.error.data.code, 'policy_behind')
   assert.equal(answer.result, undefined)
 }
 assert.equal(await r.db.prepare("SELECT 1 FROM test_records WHERE id='draft'").first(), null)
 assert.equal((await r.adopt(review)).status, 200)
 assert.ok((await save()).result._meta['com.runeditrun/review'])
 assert.equal((await r.person('/agents/api/reviews')).body.reviews.length, 1)
 assert.equal((await r.adopt()).status, 200)
 await proveAccessRevocation(r)
 await proveArgumentAnswers()
 await proveReadAuthority()
 await proveFixedRead()
 await proveSavedAuthority()
 await proveLongApproval()
 await proveHeldPayload()
 await proveStages()
 await proveOwnAi()
 await proveBusinessLimits()
 await proveGrantDiscovery(t)
 const businessReader = await r.token({ scope: 'records:read' })
 const templates = await r.mcp('resources/templates/list', {}, { token: businessReader })
 assert.deepEqual(templates.result.resourceTemplates, [{ uriTemplate: 'synthetic://record/{id}', name: 'Record' }])
 // An install with no settings row was never paired: a missing row is a stopped Business, not a running one.
 // The token also loses its subject mapping (owner_id lives in that row); the signed relay pull proves the stop reader.
 await r.db.prepare('DELETE FROM bs_settings').run()
 const unpaired = await listed()
 assert.equal(unpaired.status, 401)
 assert.match(unpaired.headers.get('www-authenticate') ?? '', /resource_metadata=/)
 assert.equal(await pull(), 404)
})
