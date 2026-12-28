import assert from 'node:assert/strict'

// One originating operation prepares distinct native items under the same public key.
export async function proveIndependentItems(r, policy) {
 const ids = ['first', 'second', 'duplicate', 'capped-a', 'capped-b']
 const prepared = await r.tool('queue.prepare', { id: ids[0], additional: ids.slice(1), idempotency_key: 'standing-items' }, { token: r.localToken })
 assert.equal(prepared.result.isError, false)
 const execute = async (id, value = 'unchanged') => (await r.person('/__queue', { id, args: { value } })).body
 // Hold the same unexpired lease that another policy decision would own.
 await r.db.prepare("UPDATE agent_door_state SET decision_lock='other',decision_until=? WHERE id=1").bind(r.c.now + 30_000).run()
 const distinct = await Promise.all(ids.slice(0, 2).map(id => execute(id)))
 assert.deepEqual(distinct.map(answer => answer.outcome), ['done', 'done'])
 for (const answer of distinct) {
  const evidence = JSON.parse(await r.db.prepare('SELECT evidence FROM agent_door_audit WHERE id=?').bind(answer.decision.id).first('evidence'))
  // Queued work keeps what could decide it: here no daily limit, and the rules for everything or for its own class.
  assert.deepEqual(evidence.usage, {})
  assert.deepEqual(evidence.document, { ...policy, rules: policy.rules.filter(rule => ['*', 'standard'].includes(rule.class)) })
 }
 assert.equal(await r.db.prepare('SELECT decision_lock FROM agent_door_state WHERE id=1').first('decision_lock'), 'other')
 await r.db.prepare("UPDATE agent_door_state SET decision_lock=NULL,decision_until=NULL WHERE decision_lock='other'").run()
 // Conflicting concurrent payloads can publish just one item.
 const raced = await Promise.all([execute('duplicate', 'left'), execute('duplicate', 'right')])
 assert.equal(raced.filter(answer => answer.outcome === 'done').length, 1)
 assert.equal(raced.find(answer => answer.outcome === 'refused').code, 'idempotency_conflict')
 assert.equal(await r.db.prepare('SELECT count(*) FROM test_effects').first('count(*)'), 3)

 // The new cap includes the usage reserved before this policy was set.
 const used = await r.db.prepare("SELECT sum(json_extract(classes,'$[0].facts.measure')) AS n FROM agent_door_usage WHERE seed='synthetic' AND json_extract(classes,'$[0].class')='standard'").first('n')
 const document = { ...policy, rules: [
  { id: 'standing-budget', class: '*', seed: 'synthetic', max_per_day: used + 1, do: 'autonomous' },
  { id: 'blocked', class: '*', do: 'blocked' },
 ] }
 const changed = await r.fetch('/agents/api/policy', { method: 'PUT', headers: { cookie: r.c.person.cookie, origin: r.c.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document }) })
 assert.equal(changed.status, 200)
 const competing = ids.slice(-2)
 const capped = await Promise.all(competing.map(id => execute(id)))
 assert.equal(capped.filter(answer => answer.outcome === 'done').length, 1)
 assert.equal(capped.find(answer => answer.outcome === 'refused').code, 'policy_blocked')
 const winner = capped.find(answer => answer.outcome === 'done')
 assert.equal(JSON.parse(await r.db.prepare('SELECT evidence FROM agent_door_audit WHERE id=?').bind(winner.decision.id).first('evidence')).usage['standing-budget:standard'], used, 'the use a daily limit counted is recorded')
 assert.deepEqual((await execute(winner.result.id)).result, winner.result)
 assert.equal((await execute(competing.find(id => id !== winner.result.id))).code, 'policy_blocked')
 assert.equal(await r.db.prepare('SELECT count(*) FROM test_effects').first('count(*)'), 4)
 assert.equal((await r.person('/agents/api/audit')).body.differs_from_policy, 0)
}
