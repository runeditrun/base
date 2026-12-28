import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, webcrypto } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autonomousPolicy, signJws } from '../conformance/crypto.mjs'
import { digest } from '../execution.ts'
import { runtime } from './runtime.mjs'
import { ownKeyFlow } from './own-key-flow.ts'

test('the installing agent grants itself a declared job under install authority; the owner lists and revokes it', async t => {
  const r = await runtime({ installer: true, paired: false, localDiscoveryScope: 'records:write' })
  t.after(() => r.close())
  const path = '/api/rer/agent-grants', aud = `${r.c.origin}${path}`
  const claims = (overrides: Record<string, unknown> = {}) => {
    const iat = Math.floor(r.c.now / 1000)
    return { v: 1, aud, job: 'records-write', scope: 'records:read records:write', agent: { id: 'company-manager', name: 'Company manager' }, expires_in: 7 * 86400, iat, exp: iat + 60, jti: randomUUID(), ...overrides }
  }
  const request = (payload: Record<string, unknown>, key = r.installer!.privateKey, kid = r.installer!.kid) => signJws(key, kid, 'rer-agent-installer-grant+jwt', payload)
  const mint = async (signed: string, headers: Record<string, string> = {}) => {
    const response = await r.fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ request: signed }) })
    return { status: response.status, body: await response.json() as any }
  }
  const call = (token: string, name: string, args: Record<string, unknown>) => r.tool(name, args, { token })

  // Refusals: a foreign key under the same kid, a person session in place of install authority, a scope wider
  // than the job declares, an undeclared job and an expired request create nothing.
  const foreign = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  assert.equal((await mint(await request(claims(), foreign.privateKey))).status, 401)
  assert.equal((await mint(await request(claims()), { cookie: r.c.person.cookie })).body.code, 'grant_request_invalid')
  assert.equal((await mint('a'.repeat(9000))).status, 413)
  const wider = await mint(await request(claims({ job: 'records-read', scope: 'records:read records:write' })))
  assert.deepEqual([wider.status, wider.body.code], [403, 'scope_not_declared'])
  assert.equal((await mint(await request(claims({ job: 'records-erase' })))).body.code, 'job_not_declared')
  assert.equal((await mint(await request(claims({ iat: Math.floor(r.c.now / 1000) - 120, exp: Math.floor(r.c.now / 1000) - 60 })))).status, 401)
  assert.equal((await r.db.prepare('SELECT count(*) AS n FROM agent_door_installer_grants').first()).n, 0)

  // Mint, then the exact request again is a replay.
  const signed = await request(claims())
  const issued = await mint(signed)
  assert.equal(issued.status, 201, JSON.stringify(issued.body))
  const grant = issued.body.grant
  assert.match(grant.token, /^rerg_[0-9a-f]{64}$/)
  assert.deepEqual([grant.agent.id, grant.job, grant.scopes], ['installer:company-manager', 'records-write', ['records:read', 'records:write']])
  assert.equal((await mint(signed)).body.code, 'grant_request_replayed')
  assert.equal((await r.db.prepare('SELECT count(*) AS n FROM agent_door_installer_grants WHERE token_hash=?').bind(grant.token).first()).n, 0, 'only the digest is kept')

  // The grant does the job: one internal write and a read, attributed to the installer agent for the owner, and nothing sent.
  const wrote = (await call(grant.token, 'records.write', { id: 'installer-record', value: 'drafted', idempotency_key: 'installer-1' })).result
  assert.equal(wrote.isError, false, JSON.stringify(wrote))
  const listed = (await call(grant.token, 'records.list', {})).result
  assert.equal(listed.isError, false)
  assert.deepEqual(listed.structuredContent.sent, [])
  assert.equal((await r.db.prepare('SELECT count(*) AS n FROM test_mail').first()).n, 0)
  const audit = (await r.db.prepare("SELECT row FROM agent_door_audit WHERE json_extract(row,'$.tool')='synthetic.records.write'").first()) as { row: string }
  const row = JSON.parse(audit.row)
  assert.deepEqual([row.agent.id, row.client_id, row.outcome], ['installer:company-manager', `installer-grant:${grant.id}`, 'done'])
  assert.ok(await r.db.prepare("SELECT 1 FROM agent_door_audit WHERE json_extract(row,'$.tool')='agent-door.grants.issue' AND json_extract(row,'$.agent.id')='installer:company-manager'").first(), 'issuance is audited')

  // A read-only job grant cannot write.
  const reader = (await mint(await request(claims({ job: 'records-read', scope: 'records:read', agent: { id: 'company-reader', name: 'Company reader' } })))).body.grant
  const templates = async (token: string) => (await r.mcp('resources/templates/list', {}, { token })).result.resourceTemplates
  assert.deepEqual(await templates(reader.token), [])
  assert.deepEqual(await templates(grant.token), [{ uriTemplate: 'synthetic://record/{id}', name: 'Record' }])
  const unread = async (token: string) => ((await r.mcp('resources/read', { uri: 'synthetic://records/1' }, { token })) as any).error.data
  const [asReader, asWriter] = [await unread(reader.token), await unread(grant.token)]
  assert.deepEqual([asReader.code, asWriter.code], ['tool_not_found', 'tool_not_found'])
  assert.ok(asWriter.message.includes('synthetic://records/1') && asWriter.message.includes('synthetic://record/{id}') && !asReader.message.includes('synthetic://record/{id}'))
  const refused = await call(reader.token, 'records.write', { id: 'installer-record', value: 'wider', idempotency_key: 'reader-1' })
  assert.equal(refused.status, 403)

  // A new grant for the same agent and job supersedes the last.
  const renewed = (await mint(await request(claims()))).body.grant
  assert.equal((await call(grant.token, 'records.list', {})).status, 401)
  assert.equal((await call(renewed.token, 'records.list', {})).result.isError, false)

  // Work done before the renewal answers from its first result, also where an earlier version saved the call.
  const repeat = async (value: string) => (await call(renewed.token, 'records.write', { id: 'installer-record', value, idempotency_key: 'installer-1' })).result
  const asked = { name: 'synthetic.records.write', arguments: { id: 'installer-record', value: 'drafted', idempotency_key: 'installer-1' } }
  for (const request of [asked, { ...asked, client_id: `installer-grant:${grant.id}` }]) {
    await r.db.prepare("UPDATE agent_door_calls SET digest=? WHERE key='installer-1'").bind(await digest(request)).run()
    assert.deepEqual((await repeat('drafted')).structuredContent, wrote.structuredContent)
    assert.equal((await repeat('other'))._meta['com.runeditrun/error'].code, 'idempotency_conflict')
  }

  // The owner sees the grants in the Agents screen and API, without secrets, and revokes the agent.
  const inventory = await r.person('/agents/api/agents')
  assert.equal(inventory.status, 200)
  assert.deepEqual(inventory.body.grants.filter((item: any) => item.agent.id === 'installer:company-manager').map((item: any) => item.state), ['active', 'superseded'])
  assert.ok(!JSON.stringify(inventory.body).includes('rerg_'))
  const page = await (await r.fetch('/agents', { headers: { cookie: r.c.person.cookie } })).text()
  assert.match(page, /Agent grants/)
  assert.match(page, /data-agent-revoke="installer:company-manager"/)
  const revoked = await r.person('/agents/api/agents/installer%3Acompany-manager/revoke', {})
  assert.equal(revoked.status, 200)
  assert.equal((await call(renewed.token, 'records.list', {})).status, 401)
  const again = await mint(await request(claims()))
  assert.deepEqual([again.status, again.body.code], [403, 'agent_revoked'], 'an owner revocation sticks against install authority')
  // An agent that never called is still revocable before its first call.
  assert.equal((await r.person('/agents/api/agents/installer%3Acompany-reader/revoke', {})).status, 200)
  assert.equal((await call(reader.token, 'records.list', {})).status, 401)
  // Each ends with an archive checkpoint. Revoking again ends nothing more.
  assert.equal((await r.person('/agents/api/agents/installer%3Acompany-reader/revoke', {})).status, 200)
  assert.equal(await r.db.prepare("SELECT count(*) AS n FROM test_contexts WHERE kind='checkpoint'").first('n'), 2)

  // A sponsor change ends the grant; the same agent id cannot be re-sponsored.
  const owned = (await mint(await request(claims({ agent: { id: 'company-owned', name: 'Owned' } })))).body.grant
  assert.equal((await call(owned.token, 'records.list', {})).result.isError, false)
  await r.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES('synthetic-owner-2','synthetic-base-2@example.com','Second Owner','owner','active',1,1)").run()
  await r.post('/__installer', { sponsor: 'synthetic-owner-2' })
  assert.equal((await call(owned.token, 'records.list', {})).status, 401)
  assert.equal((await r.person('/agents/api/agents')).body.grants.find((item: any) => item.id === owned.id).state, 'sponsor_changed')
  assert.deepEqual([(await mint(await request(claims({ agent: { id: 'company-owned', name: 'Owned' } })))).body.code], ['sponsor_changed'])
  await r.post('/__installer', {})

  // Withdrawing the key from the ring ends what it minted.
  const keyed = (await mint(await request(claims({ agent: { id: 'company-keyed', name: 'Keyed' } })))).body.grant
  await r.post('/__installer', { keys: {} })
  assert.equal((await call(keyed.token, 'records.list', {})).status, 401)
  await r.post('/__installer', {})
  assert.equal((await call(keyed.token, 'records.list', {})).result.isError, false)

  // A grant ends at its expiry.
  const short = (await mint(await request(claims({ agent: { id: 'company-short', name: 'Short' }, expires_in: 3600 })))).body.grant
  assert.equal((await call(short.token, 'records.list', {})).result.isError, false)
  await r.setNow(r.c.now + 3601 * 1000)
  assert.equal((await call(short.token, 'records.list', {})).status, 401)
})

test('without a deployer key ring the installer door is dark, and the owner lets an agent in with a key of their own', async t => {
  const r = await runtime({ paired: false, ownKeys: true, personProof: true, companyPolicy: { unnamed: { sensitive: 'Allow, but ask first for tax forms' } } })
  t.after(() => r.close())
  const response = await r.fetch('/api/rer/agent-grants', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request: 'x.y.z' }) })
  assert.equal(response.status, 404)
  await response.body?.cancel()
  assert.equal((await r.mcp('tools/list', {}, { token: `rerg_${'0'.repeat(64)}` })).status, 401)
  // A session that only holds the deployment reads the policy and saves none.
  const headers = { cookie: r.c.person.cookie, origin: r.c.origin, 'content-type': 'application/json' }, policy = '/agents/api/policy'
  const was = (await r.person(policy)).body, save = () => r.fetch(policy, { method: 'PUT', headers, body: JSON.stringify({ document: autonomousPolicy() }) })
  const saved = await save()
  assert.deepEqual([saved.status, (await saved.json() as any).code], [403, 'person_proof_required'])
  assert.deepEqual((await r.person(policy)).body, was)
  const agents = async () => await (await r.fetch('/agents', { headers })).text()
  const forms = /<form action="\/agents\/api\/policy"/, reads = await agents()
  assert.ok(reads.includes('data-person-proof') && reads.includes('sign out and sign in again by mail') && !forms.test(reads))
  // Signed in by mail, the same owner finds the form and saves.
  headers.cookie = r.c.person.cookie = await r.signIn(r.c.person.email)
  const decides = await agents()
  assert.ok(!decides.includes('data-person-proof') && forms.test(decides))
  assert.equal((await save()).status, 200)
  await ownKeyFlow(r)
})

test('rer agent-grant issue mints through the documented command with a deployer key file', async t => {
  const r = await runtime({ installer: true, paired: false })
  const dir = await mkdtemp(join(tmpdir(), 'installer-grant-'))
  t.after(async () => { await r.close(); await rm(dir, { recursive: true, force: true }) })
  const { agentGrantCommand } = await import('../../../cli/agent-grant.mjs')
  await writeFile(join(dir, 'key.json'), JSON.stringify({ kid: r.installer!.kid, jwk: await webcrypto.subtle.exportKey('jwk', r.installer!.privateKey) }))
  const shown: string[] = []
  const fetch = (url: string, init: RequestInit) => r.fetch(url, init)
  const code = await agentGrantCommand(['issue', '--origin', r.c.origin, '--key', join(dir, 'key.json'), '--job', 'records-read', '--scope', 'records:read',
    '--agent-id', 'company-manager', '--agent-name', 'Company manager', '--out', join(dir, 'grant.json')], { fetch, log: (text: string) => shown.push(text) })
  assert.equal(code, 0)
  assert.ok(!shown.join('').includes('rerg_'), 'the token is written only to the 0600 file')
  const grant = JSON.parse(await readFile(join(dir, 'grant.json'), 'utf8'))
  assert.equal((await stat(join(dir, 'grant.json'))).mode & 0o777, 0o600)
  assert.equal((await r.tool('records.list', {}, { token: grant.token })).result.isError, false)
  assert.equal(await agentGrantCommand(['key', '--out', join(dir, 'new.json')], { log: (text: string) => shown.push(text) }), 0)
  const ring = JSON.parse(shown.at(-1)!)
  assert.ok(Object.values(ring).every((jwk: any) => jwk.kty === 'EC' && !('d' in jwk)), 'the printed ring holds only public keys')
})
