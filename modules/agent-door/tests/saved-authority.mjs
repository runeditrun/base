import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { heldPolicy } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

const { unstable_splitSqlQuery: split } = createRequire(new URL('../../../default-seed/package.json', import.meta.url))('wrangler')
const approval = 'com.runeditrun/approval'
const error = 'com.runeditrun/error'
const policy = { ...heldPolicy(), rules: [heldPolicy().rules[0]] }

export async function proveSavedAuthority() {
  await legacyHolds()
  const r = await runtime({ mutationReplay: true, companyPolicy: true })
  try {
    const { c, db } = r
    const adopt = async options => assert.equal((await r.adopt(policy, { revision: 2, ...options })).status, 200)
    const iat = Math.floor(c.now / 1000)
    const hold = async (id, value = 'ok') => {
      const exp = Math.floor(c.now / 1000) + 250
      const jti = crypto.randomUUID()
      const token = await r.token({ jti, exp })
      const invoke = token => r.tool('records.guarded', { id, value, idempotency_key: id }, { token })
      const response = await invoke(token)
      const meta = response.result._meta[approval]
      assert.ok(meta, JSON.stringify(response.result))
      const path = '/agents/api/approvals/' + meta.id
      const view = async () => (await r.person(path)).body.approval
      const page = async () => (await r.fetch(meta.url, { headers: { cookie: c.person.cookie } })).text()
      const current = await view()
      const { revision, summary_sha256 } = current
      const decide = async () => (await r.person(path + '/approve', { revision, summary_sha256 })).body
      const saved = await db.prepare('SELECT saved FROM agent_door_approvals WHERE id=?').bind(meta.id).first('saved')
      assert.deepEqual(JSON.parse(saved).businessAuthority, { issuer: c.signer.issuer, origin: c.origin, installation: c.signer.installationId,
        business: c.business, subject: c.person.sub, tokenId: jti, exp })
      assert.ok(!saved.includes(token))
      assert.ok(!JSON.stringify([current, response]).includes(jti))
      assert.ok(Date.parse(meta.expires_at) > exp * 1000, 'the bearer does not end the request')
      const retire = async () => {
        const revocation = await r.sign('rer-agent-access-revocation+jwt', { iss: c.signer.issuer, aud: c.origin,
          installation_id: c.signer.installationId, business: c.business, token_id: jti, token_exp: exp, iat, exp: iat + 200 })
        assert.equal((await r.post('/api/rer/agent-access/revoke', { revocation })).status, 200)
        assert.equal((await invoke(token)).status, 401)
      }
      return { id, meta, view, page, decide, retire, poll: async () => (await invoke()).result, token, jti }
    }
    const effects = async id => db.prepare(`SELECT
      (SELECT count(*) FROM test_records WHERE id=?1) AS records,
      (SELECT count(*) FROM test_effects WHERE id=?1) AS dependents,
      (SELECT count(*) FROM agent_door_events WHERE uri='synthetic://record/'||?1) AS events`).bind(id).first()
    const none = { records: 0, dependents: 0, events: 0 }
    const once = { records: 1, dependents: 1, events: 1 }
    // An approved read and mutation fill the same allowance. Only the
    // mutation's receipt can be collected without room for another call.
    const capped = { ...policy, rules: [
      { ...policy.rules[0], seed: 'synthetic', max_per_day: 2 },
      { id: 'otherwise', class: '*', do: 'blocked' },
    ] }
    assert.equal((await r.adopt(capped)).status, 200)
    const list = async requestState => (await r.mcp('tools/call', { name: 'synthetic.records.list', arguments: {}, requestState })).result
    const pending = await list()
    assert.ok(pending.requestState)
    const path = '/agents/api/approvals/' + pending._meta[approval].id
    const view = (await r.person(path)).body.approval
    assert.equal((await r.person(path + '/approve', { revision: view.revision, summary_sha256: view.summary_sha256 })).body.approval.state, 'executed')
    const last = await hold('last')
    assert.equal((await last.decide()).approval.state, 'executed')
    const receipt = await last.poll()
    assert.equal(receipt.structuredContent.id, last.id)
    assert.equal(receipt._meta['com.runeditrun/receipt'].approval_id, last.meta.id)
    assert.deepEqual((await last.poll())._meta['com.runeditrun/receipt'], receipt._meta['com.runeditrun/receipt'])
    assert.equal((await list(pending.requestState))._meta[error].code, 'policy_blocked')
    const next = await r.tool('records.guarded', { id: 'next', value: 'ok', idempotency_key: 'next' })
    assert.equal(next.result._meta[error].code, 'policy_blocked')
    assert.deepEqual(await effects('last'), once)
    assert.deepEqual(await effects('next'), none)
    assert.equal(await db.prepare('SELECT count(*) FROM agent_door_usage').first('count(*)'), 2)
    assert.equal((await r.person('/agents/api/audit')).body.differs_from_policy, 0)
    await adopt()
    assert.deepEqual((await last.poll())._meta['com.runeditrun/receipt'], receipt._meta['com.runeditrun/receipt'], 'a later policy keeps the receipt with its key')

    const valid = await hold('valid')
    const lost = await hold('lost')
    await lost.retire()
    assert.equal((await lost.view()).state, 'refused')
    assert.equal((await lost.poll())._meta[error].code, 'approval_authority_lost')
    assert.equal((await lost.decide()).approval.code, 'approval_authority_lost')
    assert.doesNotMatch(await lost.page(), /data-approval-action/)
    assert.equal(await db.prepare("SELECT 1 FROM test_contexts WHERE actor='lost'").first(), null)
    assert.deepEqual(await effects('lost'), none)
    assert.equal((await valid.decide()).approval.state, 'executed')
    assert.deepEqual(await effects('valid'), once)
    await valid.retire()
    assert.equal((await valid.poll()).structuredContent.id, 'valid')
    assert.equal((await valid.decide()).approval.state, 'executed')

    // A completed read uses the current native view on retry, so it still
    // needs the original authority. It cannot be renewed by the polling token.
    const readId = crypto.randomUUID()
    const readToken = await r.token({ jti: readId, exp: iat + 250 })
    const read = async (token, requestState) => r.mcp('resources/read', { uri: 'synthetic://record/valid', requestState }, { token })
    const readAnswer = (await read(readToken)).error.data
    assert.ok(readAnswer.approval, JSON.stringify(readAnswer))
    const { approval: readApproval, requestState } = readAnswer
    const readPath = '/agents/api/approvals/' + readApproval.id
    const { revision, summary_sha256 } = (await r.person(readPath)).body.approval
    assert.equal((await r.person(readPath + '/approve', { revision, summary_sha256 })).body.approval.state, 'executed')
    assert.ok((await read(undefined, requestState)).result.contents.length)
    const revocation = await r.sign('rer-agent-access-revocation+jwt', { iss: c.signer.issuer, aud: c.origin,
      installation_id: c.signer.installationId, business: c.business, token_id: readId, token_exp: iat + 250, iat, exp: iat + 200 })
    assert.equal((await r.post('/api/rer/agent-access/revoke', { revocation })).status, 200)
    const readCount = () => db.prepare("SELECT count(*) FROM test_contexts WHERE kind='read'").first('count(*)')
    const before = await readCount()
    assert.equal((await read(undefined, requestState)).error.data.code, 'approval_authority_lost')
    assert.equal(await readCount(), before)
    assert.equal((await r.person(readPath)).body.approval.state, 'executed')

    const relay = async held => {
      const iat = Math.floor(c.now / 1000)
      const pull = await r.sign('rer-agent-decisions+jwt', { v: 1, iss: c.signer.issuer, aud: c.origin,
        sub: c.signer.installationId, business: c.business, after: 0, limit: 200, iat, exp: iat + 60, jti: crypto.randomUUID() })
      const { decisions } = await (await r.post('/api/rer/agent-decisions', { pull })).json()
      const view = await held.view()
      assert.ok(!JSON.stringify(decisions).includes(held.jti))
      assert.equal(decisions.find(row => row.id === view.decision_id).approval.state, view.state)
    }
    const dashboard = async () => (await r.fetch('/agents', { headers: { cookie: c.person.cookie } })).text()
    const during = async (held, withdraw, committed = false) => {
      const pending = held.decide()
      try {
        for (let i = 0; !await db.prepare("SELECT 1 FROM test_contexts WHERE actor=? AND kind='guard-entered'").bind(held.id).first(); i++) {
          assert.ok(i < 200, 'tool reached native wait')
          await delay(10)
        }
        assert.equal((await held.view()).state, 'executing')
        assert.doesNotMatch(await held.page(), /data-approval-action/)
        assert.ok(!(await dashboard()).includes(`data-approval-id="${held.meta.id}"`))
        await relay(held)
        assert.equal((await held.poll())._meta[error].code, 'approval_executing')
        assert.equal((await held.decide()).approval.state, 'executing')
        await withdraw()
        // Neither withdrawal nor reaching the deadline can prove no effect.
        const overdue = c.now >= Date.parse(held.meta.expires_at)
        assert.equal((await held.view()).state, overdue ? 'uncertain' : 'executing')
        assert.equal((await held.poll())._meta[error].code, overdue ? 'approval_uncertain' : 'approval_executing')
      } finally {
        await db.prepare("UPDATE test_contexts SET kind='release' WHERE actor=?").bind(held.id).run()
      }
      const answer = await pending
      const reserved = await db.prepare(`SELECT count(*) AS n FROM agent_door_usage u JOIN agent_door_audit a ON a.id=u.decision_id
        WHERE json_extract(a.row,'$.approval.id')=?`).bind(held.meta.id).first('n')
      assert.equal(reserved, committed ? 1 : 0)
      if (committed) {
        assert.equal(answer.approval.state, 'executed')
        assert.equal((await held.poll()).structuredContent.id, held.id)
        assert.deepEqual(await effects(held.id), once)
        return
      }
      assert.equal(answer.approval.code, 'approval_authority_lost', JSON.stringify(answer))
      assert.equal((await held.poll())._meta[error].code, 'approval_authority_lost')
      assert.deepEqual(await effects(held.id), none)
    }
    const race = await hold('race', 'wait')
    await during(race, race.retire)
    const won = await hold('won', 'committed')
    await during(won, won.retire, true)
    const stop = await hold('stop')
    await during(await hold('resume', 'wait'), async () => {
      await adopt({ paused: true })
      await adopt()
    })
    assert.equal((await stop.decide()).approval.code, 'approval_authority_lost')
    const consent = await hold('consent')
    const revoked = { agents: [], consents: [c.consent] }
    await adopt({ revoked })
    assert.equal((await r.mcp('tools/list')).status, 401)
    c.consent = crypto.randomUUID()
    await adopt({ revoked })
    assert.equal((await consent.poll())._meta[error].code, 'approval_authority_lost')
    assert.equal((await consent.decide()).approval.code, 'approval_authority_lost')
    assert.deepEqual(await effects('consent'), none)
    assert.deepEqual(await effects('valid'), once)
    await db.prepare("INSERT INTO test_records(id,value,version) VALUES('conflict','prior',1)").run()
    const conflict = await hold('conflict')
    assert.equal((await conflict.decide()).approval.code, 'conflict')
    assert.deepEqual(await effects('conflict'), { ...none, records: 1 })
    const unknown = await hold('unknown', 'uncertain')
    assert.equal((await unknown.decide()).approval.state, 'uncertain')
    assert.equal((await unknown.poll())._meta[error].code, 'approval_uncertain')
    assert.match(await unknown.page(), /data-approval-state="uncertain"/)
    await relay(unknown)
    assert.ok((await dashboard()).includes(`href="/agents/approvals/${unknown.meta.id}"`))
    assert.deepEqual(await effects('unknown'), { ...once, events: 0 })
    const expired = await hold('expired'), late = await hold('late', 'wait')
    await during(late, async () => {
      await r.setNow(Date.parse(late.meta.expires_at))
      await adopt({ revoked })
    })
    assert.equal((await expired.decide()).code, 'approval_expired')
    assert.equal((await expired.poll())._meta[error].code, 'approval_expired')
    assert.deepEqual(await effects('expired'), none)
    const paused = await hold('local-pause')
    for (const value of [true, false]) assert.equal((await r.person('/agents/api/pause', { paused: value })).status, 200)
    assert.equal((await paused.decide()).approval.code, 'approval_authority_lost')
    const detached = await hold('detached')
    await during(await hold('native-stop', 'wait'), async () => {
      assert.equal((await r.person('/__stop', {})).status, 200)
      await db.prepare('UPDATE bs_settings SET stopped=0').run()
    })
    assert.equal((await detached.decide()).approval.code, 'sponsor_unavailable')
    assert.deepEqual(await effects('detached'), none)
    // Without a trigger that withdraws, nothing is held and nothing that waits runs.
    for (const name of ['agent_door_approval_withdrawn', 'agent_door_approval_stop']) {
      const waits = await hold('before-' + name), sql = await db.prepare('SELECT sql FROM sqlite_schema WHERE name=?').bind(name).first('sql')
      await db.prepare('DROP TRIGGER ' + name).run()
      assert.equal((await r.tool('records.guarded', { id: name, value: 'ok', idempotency_key: name })).result._meta[error].code, 'approval_authority_lost')
      assert.equal((await waits.decide()).approval.code, 'approval_authority_lost')
      assert.deepEqual(await effects('before-' + name), none)
      await db.prepare(sql).run()
    }
    for (const table of ['agent_door_approvals', 'agent_door_calls', 'agent_door_audit', 'agent_door_events', 'test_callbacks']) {
      const data = JSON.stringify((await db.prepare('SELECT * FROM ' + table).all()).results)
      for (const held of [valid, lost, race, unknown]) {
        assert.ok(!data.includes(held.token), table)
        assert.ok(!data.includes(held.jti), table)
      }
    }
  } finally { await r.close() }
}

// Open real source-less holds with the frozen verifier. Exercise both the
// runtime fallback and the one-time upgrade without granting old work a token.
async function legacyHolds() {
  const r = await runtime({ legacyCredentials: true })
  try {
    assert.equal((await r.adopt(policy)).status, 200)
    const open = async (id, token) => {
      const args = { id, value: id, idempotency_key: id }
      const poll = async () => (await r.tool('records.write', args, { token })).result
      const path = '/agents/api/approvals/' + (await poll())._meta[approval].id
      const { revision, summary_sha256 } = (await r.person(path)).body.approval
      return { poll, decide: async () => (await r.person(path + '/approve', { revision, summary_sha256 })).body.approval }
    }
    const early = await open('early'), old = await open('old'), tagged = await open('tagged')
    const inFlight = await open('in-flight')
    await r.db.prepare("UPDATE agent_door_approvals SET state='executing' WHERE json_extract(saved,'$.key')='in-flight'").run()
    const local = await open('local', r.localToken)
    const embedded = (await r.person('/__embedded', { consent: 'native', scopes: ['records:write'],
      args: { id: 'embedded', value: 'ok', idempotency_key: 'embedded' } })).body
    await r.db.prepare("UPDATE agent_door_approvals SET saved=json_set(saved,'$.principal.source','business') WHERE json_extract(saved,'$.key')='tagged'").run()
    await r.upgrade()
    assert.equal((await early.poll())._meta[error].code, 'approval_unbound')
    assert.equal((await early.decide()).code, 'approval_unbound')
    for (const sql of split(await readFile(new URL('../schema/saved-authority.sql', import.meta.url), 'utf8'))) await r.db.prepare(sql).run()
    assert.equal((await inFlight.decide()).state, 'uncertain')
    assert.equal((await inFlight.poll())._meta[error].code, 'approval_uncertain')
    for (const request of [old, tagged]) {
      assert.equal((await request.decide()).code, 'approval_unbound')
      assert.equal((await request.poll())._meta[error].code, 'approval_unbound')
    }
    // Nothing ran, so the agent makes the same call with a new key. The owner reads in one line which requests the update closed.
    const { result } = await r.tool('records.write', { id: 'old', value: 'old', idempotency_key: 'old' }, { version: '2025-11-25' })
    const told = JSON.parse(result.content[0].text)
    assert.ok(/Nothing ran/.test(told.message) && /same call again with a new idempotency_key/.test(told.next) && !/switch keys/.test(told.next), told.next)
    assert.ok((await r.tool('records.write', { id: 'old', value: 'old', idempotency_key: 'old-again' })).result._meta[approval].id)
    const agents = await (await r.fetch('/agents', { headers: { cookie: r.c.person.cookie } })).text()
    const line = /<p class="meta" data-approvals-closed-by-update>.*?<\/p>/.exec(agents)?.[0] ?? ''
    assert.ok(line.includes('closed these 3 requests before anybody answered') && line.split('/agents/approvals/').length === 4, line)
    assert.deepEqual((await r.db.prepare("SELECT state,expires_at IS NOT NULL AS closed FROM agent_door_calls WHERE key IN ('old','tagged')").all()).results,
      [{ state: 'refused', closed: 1 }, { state: 'refused', closed: 1 }])
    assert.equal((await local.decide()).state, 'executed')
    const path = '/agents/api/approvals/' + embedded.approval.id
    const { revision, summary_sha256 } = (await r.person(path)).body.approval
    assert.equal((await r.person(path + '/approve', { revision, summary_sha256 })).body.approval.state, 'executed')
    assert.deepEqual((await r.db.prepare('SELECT id FROM test_records ORDER BY id').all()).results, [{ id: 'embedded' }, { id: 'local' }])
  } finally { await r.close() }
}
