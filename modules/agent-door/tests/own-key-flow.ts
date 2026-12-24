import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { validateOwnKeys } from '../own-keys.ts'
import type { Runtime } from '../types.ts'
import type { runtime } from './runtime.mjs'

type Door = Awaited<ReturnType<typeof runtime>>
const OWNER_2 = 'synthetic-base-2@example.com', DAY = 86400000

/** An owner lets an agent in on a door with neither Business nor an installer key ring: make, use, approve, stop, and every way a key ends. */
export async function ownKeyFlow(r: Door) {
  const keys = '/agents/api/keys'
  const make = async (body: Record<string, unknown>, cookie = r.c.person.cookie) => {
    const response = await r.post(keys, body, { cookie })
    return { status: response.status, body: await response.json() as any }
  }
  const key = async (name: string, access: string, cookie?: string) => {
    const made = await make({ name, access, days: 30 }, cookie)
    assert.equal(made.status, 201, JSON.stringify(made.body))
    // A second key does not take the place of the first in the agent's own settings.
    const { claude_code, codex } = made.body.connect, connection = /\[mcp_servers\.([\w-]+)\]/.exec(codex)![1]!
    assert.ok(claude_code.includes(` ${connection} ${r.c.origin}/mcp `) && !connections.has(connection), claude_code.split(' --header')[0])
    connections.add(connection)
    return made.body.key as { id: string; agent: string; token: string; ends_at: string }
  }
  const connections = new Set<string>()
  const list = async (token: string) => await r.tool('records.list', {}, { token }) as any
  const stateOf = async (id: string) => (await r.person(keys)).body.keys.find((item: any) => item.id === id)
  const stop = (agent: string) => r.person(`/agents/api/agents/${encodeURIComponent(agent)}/revoke`, {})
  const approve = async (id: string) => {
    const { approval } = (await r.person(`/agents/api/approvals/${id}`)).body
    return await r.person(`/agents/api/approvals/${id}/approve`, { revision: approval.revision, summary_sha256: approval.summary_sha256 })
  }

  // The owner reads the tool's own sentence under its choice, and each action the policy lets go on a line of its own.
  const formPage = await r.fetch('/agents/keys', { headers: { cookie: r.c.person.cookie } }), form = await formPage.text()
  assert.equal(formPage.headers.get('referrer-policy'), 'strict-origin', 'a form on the page that posts by itself keeps its Origin')
  assert.deepEqual([...form.matchAll(/data-own-key-words="(\w+)">([^<]*)</g)].map(match => match.slice(1)), [['work', 'It cannot pay &lt;anybody&gt;.']])
  const unasked = /data-own-key-unasked>.*?<\/ul>/s.exec(form)?.[0]
  assert.ok(unasked?.includes('<li>Write record</li>'), unasked)
  const bad = { options: { ownKeys: { look: ['records:read'], words: { look: ' ' } } }, tools: [] } as unknown as Runtime
  assert.throws(() => validateOwnKeys(bad), /one sentence/)

  // What is not offered makes no key.
  for (const [body, field] of [[{ name: ' ', access: 'look', days: 30 }, 'name'], [{ name: 'Agent', access: 'all', days: 30 }, 'access'], [{ name: 'Agent', access: 'look', days: 91 }, 'days']] as const) {
    const refused = await make(body)
    assert.deepEqual([refused.status, refused.body.field], [400, field])
  }

  // "Look only" sees and calls nothing that writes. The key is kept as a digest and never shown again.
  const looker = await make({ name: 'Reader', access: 'look', days: 7 }), look = looker.body.key
  assert.match(look.token, /^rerk_[0-9a-f]{64}$/)
  assert.equal(Date.parse(look.ends_at), r.c.now + 7 * DAY)
  assert.equal(looker.body.connect.address, `${r.c.origin}/mcp`)
  assert.ok(looker.body.connect.claude_code.includes(look.token) && looker.body.connect.codex.includes(look.token))
  const saved = await r.db.prepare('SELECT * FROM agent_door_installer_grants WHERE id=?').bind(look.id).first() as { token_hash: string }
  assert.equal(saved.token_hash, createHash('sha256').update(look.token).digest('hex'))
  const offered = (await r.mcp('tools/list', {}, { token: look.token }) as any).result.tools
  assert.ok(offered.length && offered.every((tool: any) => tool.annotations.readOnlyHint), JSON.stringify(offered.map((tool: any) => tool.name)))
  assert.equal((await list(look.token)).result.isError, false)
  // The agent hears what its owner can do about it. No authorization server or consent widens a key.
  const narrow = await r.tool('records.write', { id: 'own-1', value: 'no', idempotency_key: 'look-1' }, { token: look.token }) as any
  assert.equal(narrow.status, 403)
  assert.ok(narrow.error.data.next.startsWith(`Ask the owner of this app for a new key with "Look and work", which they make at ${r.c.origin}/agents/keys`), narrow.error.data.next)

  // No key makes a key or decides, with or without the owner's cookie beside it.
  const work = await key('Worker', 'work')
  for (const headers of [{ authorization: `Bearer ${work.token}` }, { authorization: `Bearer ${work.token}`, cookie: r.c.person.cookie }]) {
    const response = await r.post(keys, { name: 'Child', access: 'work', days: 90 }, headers)
    assert.deepEqual([response.status, (await response.json() as any).code], [403, 'person_session_required'])
  }

  // The owner's policy holds everyday work: the call waits, the key cannot say yes, the owner can, and the agent collects the result.
  const classes = ['standard', 'external', 'access', 'destructive', 'sensitive'], answer = (cls: string) => cls === 'sensitive' ? 'autonomous' : 'approval'
  const policy = await r.fetch('/agents/api/policy', { method: 'PUT', headers: { cookie: r.c.person.cookie, origin: r.c.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document: { schema: 'rer-agent-policy/1', catalogue: 'rer-agent-classes/1',
    rules: classes.map(cls => ({ id: cls, class: cls, ...answer(cls) === 'approval' ? { do: 'approval', approver: ['role:owner'], wait: 'P30D' } : { do: answer(cls) } })), reviewers: ['role:owner'], spend: { none: true } } }) })
  assert.equal(policy.status, 200, await policy.text())
  // The form that can say this policy is still there after the save, with what was saved.
  const agents = async () => await (await r.fetch('/agents', { headers: { cookie: r.c.person.cookie } })).text()
  const form = /<form [^>]*data-create-policy[\s\S]*?<\/form>/.exec(await agents())?.[0] ?? ''
  assert.deepEqual([...form.matchAll(/data-policy-class="(\w+)"[\s\S]*?value="(\w+)" selected/g)].map(match => match.slice(1)).sort(), classes.map(cls => [cls, answer(cls)]).sort())
  const ask = { id: 'own-2', value: 'asked', idempotency_key: 'work-1' }
  const held = await r.tool('records.write', ask, { token: work.token }) as any
  assert.equal(held.result.resultType, 'input_required', JSON.stringify(held))
  const approval = held.result._meta['com.runeditrun/approval'].id
  const own = await r.post(`/agents/api/approvals/${approval}/approve`, {}, { authorization: `Bearer ${work.token}`, cookie: r.c.person.cookie })
  assert.equal(own.status, 403); await own.body?.cancel()
  assert.equal(await r.db.prepare("SELECT 1 FROM test_records WHERE id='own-2'").first(), null)
  assert.equal((await approve(approval)).body.approval.state, 'executed')
  const collected = await r.mcp('tools/call', { name: 'synthetic.records.write', arguments: ask, requestState: held.result.requestState }, { token: work.token }) as any
  assert.equal(collected.result.structuredContent.value, 'asked', JSON.stringify(collected))

  // The owner sees who made each key, when it was used and what it did last, on the page too.
  const seen = await stateOf(work.id)
  assert.deepEqual([seen.state, seen.access, seen.last_action.tool], ['active', 'work', 'synthetic.records.write'])
  assert.equal(Date.parse(seen.last_used_at), Math.floor(r.c.now / 60000) * 60000)
  const page = await (await r.fetch('/agents/keys', { headers: { cookie: r.c.person.cookie } })).text()
  for (const text of ['Reader', 'Worker', 'Look and work', `data-own-key="${work.id}"`, 'Send record: Sending outside the company: Ask first. Sensitive information: Allow']) assert.ok(page.includes(text), text)
  for (const token of [look.token, work.token]) assert.ok(!page.includes(token) && !JSON.stringify((await r.person(keys)).body).includes(token))

  // Stop ends the key at once, and what it asked for cannot run afterwards. The other key goes on.
  const late = await r.tool('records.write', { id: 'own-3', value: 'late', idempotency_key: 'work-2' }, { token: work.token }) as any
  assert.equal((await stop(work.agent)).status, 200)
  const { status, error: refusal } = await list(work.token)
  assert.deepEqual([status, refusal.data.code, refusal.data.next.includes(`${r.c.origin}/agents/keys`), /oauth/.test(refusal.data.next)], [401, 'unauthenticated', true, false])
  const ended = late.result._meta['com.runeditrun/approval'].id
  const requestPage = async () => (await (await r.fetch(`/agents/approvals/${ended}`, { headers: { cookie: r.c.person.cookie } })).text()).replace(/ nonce="[^"]*"/g, '')
  const closed = await requestPage()
  assert.match(closed, /data-approval-state="refused"[^>]*><strong>Refused: the key or access of this agent was stopped/)
  assert.ok(!closed.includes('data-approval-action') && !closed.includes('the person it works for'))
  await approve(ended)
  assert.equal(await r.db.prepare("SELECT 1 FROM test_records WHERE id='own-3'").first(), null)
  // A request that an older door left waiting says the same as soon as it is opened.
  await r.db.prepare("UPDATE agent_door_approvals SET state='pending',result=NULL,saved=json_remove(saved,'$.withdrawn') WHERE id=?").bind(ended).run()
  assert.equal(await requestPage(), closed)
  assert.equal((await stateOf(work.id)).state, 'stopped')
  assert.equal((await list(look.token)).status, 200)
  const unused = await key('Unused', 'look')
  assert.equal((await stop(unused.agent)).status, 200)
  assert.equal((await list(unused.token)).status, 401)
  assert.equal((await list(`rerk_${'0'.repeat(64)}`)).status, 401)

  // The history says who made and stopped a key, paused and resumed, once for each change and never with the key.
  for (const paused of [true, true, false]) assert.equal((await r.person('/agents/api/pause', { paused })).status, 200)
  assert.equal((await stop(unused.agent)).status, 200)
  const { results: history } = await r.db.prepare(`SELECT agent,json_extract(row,'$.tool') AS tool,json_extract(row,'$.sponsor.name') AS person,row FROM agent_door_audit
    WHERE json_extract(row,'$.decision')='owner' ORDER BY sequence`).all<{ agent: string; tool: string; person: string; row: string }>()
  assert.deepEqual(history.map(row => [row.tool.replace('agent-door.', ''), row.agent]), [['agent-key.made', look.agent], ['agent-key.made', work.agent], ['agent-key.stopped', work.agent],
    ['agent-key.made', unused.agent], ['agent-key.stopped', unused.agent], ['agents.paused', ''], ['agents.resumed', '']])
  assert.ok(history.every(row => row.person === history[0]!.person) && !history.some(row => row.row.includes('rerk_')))
  const recent = await agents()
  for (const text of ['Agent key made', 'Agent key stopped', 'Agents paused', 'Agents resumed', `>${history[0]!.person} · Done by the owner`]) assert.ok(recent.includes(text), text)
  assert.equal((await stateOf(work.id)).last_action.tool, 'synthetic.records.write')

  // A key ends with its maker's access, and access given back does not bring it back. Only an owner makes one.
  await r.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES('own-key-owner',?,'Second Owner','owner','active',1,1)").bind(OWNER_2).run()
  const cookie = await r.signIn(OWNER_2), second = await key('Theirs', 'look', cookie)
  assert.equal((await list(second.token)).status, 200)
  await r.db.prepare("UPDATE oa_operators SET role='member' WHERE id='own-key-owner'").run()
  assert.equal((await list(second.token)).status, 401)
  const member = await r.signIn(OWNER_2)
  assert.equal((await make({ name: 'Member', access: 'look', days: 7 }, member)).status, 403)
  assert.equal((await r.fetch('/agents/keys', { headers: { cookie: member } })).status, 403)
  await r.db.prepare("UPDATE oa_operators SET role='owner' WHERE id='own-key-owner'").run()
  assert.equal((await list(second.token)).status, 401)
  assert.equal((await stateOf(second.id)).state, 'access_ended')

  // Every key ends on its own date. The owner's session ended before it, so they sign in again to look.
  await r.setNow(r.c.now + 7 * DAY)
  assert.equal((await list(look.token)).status, 401)
  const again = await (await r.fetch(keys, { headers: { cookie: await r.signIn(r.c.person.email) } })).json() as any
  assert.equal(again.keys.find((item: any) => item.id === look.id).state, 'expired')
}
