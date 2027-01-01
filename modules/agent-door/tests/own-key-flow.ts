import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { validateOwnKeys } from '../own-keys.ts'
import type { Runtime } from '../types.ts'
import { press, shownAnswers } from './policy-press.ts'
import type { runtime } from './runtime.mjs'

type Door = Awaited<ReturnType<typeof runtime>>
const OWNER_2 = 'synthetic-base-2@example.com', DAY = 86400000

/** The plain choices stay for every document with one plain rule per class, and a save changes only what the owner changed. */
async function ownPolicyForm(r: Door, classes: string[]) {
  type Rule = Record<string, unknown> & { id: string; class: string; do: string }
  const all = { schema: 'rer-agent-policy/1', catalogue: 'rer-agent-classes/1', spend: { none: true } }
  const ask = (id: string, cls: string, more = {}): Rule => ({ id, class: cls, do: 'approval', approver: ['role:owner'], wait: 'P30D', ...more })
  const save = async (document: unknown) => {
    const response = await r.fetch('/agents/api/policy', { method: 'PUT', headers: { cookie: r.c.person.cookie, origin: r.c.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document }) })
    assert.equal(response.status, 200, await response.text())
    return (await r.person('/agents/api/policy')).body as { document: { rules: Rule[] }; revision: number }
  }
  const page = async () => await (await r.fetch('/agents', { headers: { cookie: r.c.person.cookie } })).text()
  const said = (html: string, cls: string) => new RegExp(`data-policy-question="${cls}".*?</select>`, 's').exec(html)![0]

  // The first save. A rule that names a kind and allows it is the owner's yes, so an answer nobody changed never becomes one.
  await r.db.prepare('UPDATE agent_door_state SET local_document=NULL,local_revision=0 WHERE id=1').run()
  const start = await page()
  // Nothing here holds the first record sent outside, so the owner has to answer that one, and reads what Allow lets go.
  assert.deepEqual(shownAnswers(start), Object.fromEntries(classes.map(cls => [cls, cls === 'external' ? undefined : 'unnamed'])))
  assert.match(said(start, 'external'), /data-not-chosen>[^<]*the first time too: [^<]*Send record/)
  const only = press(start, { standard: 'approval', external: 'unnamed' })
  assert.deepEqual(only.rules.filter((rule: Rule) => classes.includes(rule.class)), [ask('standard', 'standard')])
  // Where the app still asks, allowing all is an answer of its own, and the owner can go back.
  assert.match(said(start, 'sensitive'), /value="unnamed" selected>Allow, but ask first for tax forms</)
  await save(only)
  assert.equal(shownAnswers(await page()).external, 'unnamed', 'a saved answer is shown')
  await save(press(await page(), { sensitive: 'autonomous' }))
  assert.deepEqual([shownAnswers(await page()).sensitive, shownAnswers(await page()).access], ['autonomous', 'unnamed'])
  assert.deepEqual((await save(press(await page(), { sensitive: 'unnamed' }))).document.rules.filter(rule => classes.includes(rule.class)), [ask('standard', 'standard')])

  // Own names, an own approver and wait, no reviewers: the choices are there, and a save that changes nothing changes nothing.
  const own = { ...all, rules: [ask('everyday', 'standard', { approver: ['sponsor', 'role:owner'], wait: 'P7D' }), ...classes.slice(1).map((cls, i) => ask('rule-' + i, cls))] }
  const first = await save(own), html = await page()
  assert.equal([...html.matchAll(/data-policy-class=/g)].length, classes.length)
  assert.match(said(html, 'standard'), /Now: Ask first\. The person the agent works for or an owner says yes within 7 days\. Another answer here drops that</)
  assert.deepEqual(press(html, {}), own)
  assert.equal((await save(press(html, {}))).revision, first.revision)
  // Ten changes of mind in a row, each from the page the last one left.
  for (let turn = 0; turn < 10; turn++) {
    const answer = turn % 2 ? 'approval' : 'autonomous', { rules } = (await save(press(await page(), { standard: answer }))).document
    assert.deepEqual([rules[0]!.id, rules[0]!.do, rules.length], ['everyday', answer, classes.length])
    assert.deepEqual(rules.slice(1), own.rules.slice(1), 'what the owner did not change stays as it was')
  }
  // One rule for the rest answers what no rule names. A changed answer gets a rule of its own, beside a name that is taken.
  await save({ ...all, rules: [ask('standard', '*')] })
  const rest = press(await page(), { standard: 'blocked' })
  assert.deepEqual(rest.rules, [ask('standard', '*'), { id: 'standard-2', class: 'standard', do: 'blocked' }])
  assert.doesNotMatch(said(await page(), 'external'), /value="unnamed" selected/, 'an ask for the rest is an ask for customer sends too')
  // Customer sends go back to allowed by no name. Whatever else the rest had held stays held, by name.
  const opened = press(await page(), { external: 'unnamed' })
  assert.deepEqual(opened.rules.find((rule: Rule) => rule.class === '*'), { id: 'approved-tools', class: '*', do: 'autonomous' })
  assert.ok(!opened.rules.some((rule: Rule) => rule.class === 'external'))
  assert.ok(opened.rules.length > classes.length && opened.rules.every((rule: Rule) => rule.class === '*' || rule.do === 'approval'), JSON.stringify(opened.rules))
  await save(opened)
  assert.deepEqual(press(await page(), { sensitive: 'review' }).reviewers, ['role:owner'])
  // An action of two kinds, one of which asks, can still run without asking. The key page names it, and says so.
  const unasked = async () => /data-own-key-unasked>.*?<\/ul>/s.exec(await (await r.fetch('/agents/keys', { headers: { cookie: r.c.person.cookie } })).text())?.[0] ?? ''
  for (const [external, sensitive, line] of [['autonomous', 'approval', 'Send record (may ask)'], ['approval', 'autonomous', 'Send record (may ask)'], ['autonomous', 'blocked', 'Send record (not in every case)'],
    ['autonomous', 'autonomous', 'Send record'], ['approval', 'approval', null], ['approval', 'blocked', null]] as const) {
    await save(press(await page(), { external, sensitive }))
    const listed = await unasked()
    assert.ok(line ? listed.includes(`<li>${line}</li>`) : !listed.includes('Send record'), listed)
  }
  // A limit, or a rule for one agent, says more than one answer can.
  for (const more of [{ id: 'few', class: 'external', do: 'autonomous', max_per_day: 5 }, { id: 'one', class: 'standard', do: 'blocked', agent: 'some-agent' }]) {
    await save({ ...own, rules: [...own.rules, more] })
    assert.doesNotMatch(await page(), /data-policy-class=/)
  }
}

/** An owner lets an agent in on a door with neither Business nor an installer key ring: make, use, approve, stop, and every way a key ends. */
export async function ownKeyFlow(r: Door) {
  const keys = '/agents/api/keys'
  const make = async (body: Record<string, unknown>, cookie = r.c.person.cookie) => {
    const response = await r.post(keys, body, { cookie })
    return { status: response.status, body: await response.json() as any }
  }
  const connections = new Set<string>()
  const key = async (name: string, access: string, days = 30, cookie?: string) => {
    const made = await make({ name, access, days }, cookie)
    assert.equal(made.status, 201)
    // A second key does not take the place of the first in the agent's own settings.
    const { address, claude_code, codex } = made.body.connect, connection = /\[mcp_servers\.([\w-]+)\]/.exec(codex)![1]!
    assert.equal(address, `${r.c.origin}/mcp`)
    assert.ok(!connections.has(connection))
    assert.ok(codex.includes(`url = "${address}"`) && codex.includes(`Authorization = "Bearer ${made.body.key.token}"`))
    assert.ok(!claude_code.includes(made.body.key.token), 'the pasted shell command must never contain the key')
    assert.ok(claude_code.includes(JSON.stringify(address)) && claude_code.split('\n').some((line: string) => line.trim() === `claude mcp add-json --scope user ${connection} -`))
    connections.add(connection)
    return made.body.key as { id: string; agent: string; token: string; ends_at: string }
  }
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
  const look = await key('Reader', 'look', 7)
  assert.match(look.token, /^rerk_[0-9a-f]{64}$/)
  assert.equal(Date.parse(look.ends_at), r.c.now + 7 * DAY)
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
  await ownPolicyForm(r, classes)
  const policy = await r.fetch('/agents/api/policy', { method: 'PUT', headers: { cookie: r.c.person.cookie, origin: r.c.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document: { schema: 'rer-agent-policy/1', catalogue: 'rer-agent-classes/1',
    rules: classes.map(cls => ({ id: cls, class: cls, ...answer(cls) === 'approval' ? { do: 'approval', approver: ['role:owner'], wait: 'P30D' } : { do: answer(cls) } })), reviewers: ['role:owner'], spend: { none: true } } }) })
  assert.equal(policy.status, 200, await policy.text())
  // The form that can say this policy is still there after the save, with what was saved.
  const agents = async () => await (await r.fetch('/agents', { headers: { cookie: r.c.person.cookie } })).text()
  const answers = /<form [^>]*data-create-policy[\s\S]*?<\/form>/.exec(await agents())?.[0] ?? ''
  assert.deepEqual([...answers.matchAll(/data-policy-class="(\w+)"[\s\S]*?value="(\w+)" selected/g)].map(match => match.slice(1)).sort(), classes.map(cls => [cls, answer(cls)]).sort())
  const ask = { id: 'own-2', value: 'asked', idempotency_key: 'work-1' }
  const held = await r.tool('records.write', ask, { token: work.token }) as any
  assert.equal(held.result.resultType, 'input_required', JSON.stringify(held))
  const approval = held.result._meta['com.runeditrun/approval'].id
  // A client that opens links was asked, and repeats by itself. While nobody has answered it is not asked again: its agent reads where the owner answers.
  assert.equal(held.result.inputRequests.approval.params.url, held.result._meta['com.runeditrun/approval'].url)
  const repeated = (await r.mcp('tools/call', { name: 'synthetic.records.write', arguments: ask, requestState: held.result.requestState }, { token: work.token }) as any).result
  const waits = JSON.parse(repeated.content[0].text)
  assert.deepEqual([repeated.resultType, waits.code, waits.status, waits.approval.id, repeated._meta['com.runeditrun/approval'].id], ['complete', 'approval_required', 'pending', approval, approval])
  assert.ok(waits.message.includes(`/agents/approvals/${approval}`), waits.message)
  assert.equal((await r.mcp('tools/call', { name: 'synthetic.records.write', arguments: ask, requestState: 'not-this-request' }, { token: work.token }) as any).result.resultType, 'input_required')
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
  for (const connection of connections) assert.ok(page.includes(connection))
  for (const text of ['Reader', 'Worker', 'Look and work', `data-own-key="${work.id}"`, 'Send record: Sending outside the company: Ask first. Sensitive information: Allow']) assert.ok(page.includes(text), text)
  for (const token of [look.token, work.token]) assert.ok(!page.includes(token) && !JSON.stringify((await r.person(keys)).body).includes(token))

  // Stop ends the key at once, and what it asked for cannot run afterwards. The other key goes on.
  const late = await r.tool('records.write', { id: 'own-3', value: 'late', idempotency_key: 'work-2' }, { token: work.token }) as any
  assert.deepEqual([await stop(work.agent)].map(({ status, body }) => [status, body]), [[200, { revoked: true, closed: 1 }]])
  const { status, error: refusal } = await list(work.token)
  assert.deepEqual([status, refusal.data.code, refusal.data.next.includes(`${r.c.origin}/agents/keys`), /oauth/.test(refusal.data.next)], [401, 'unauthenticated', true, false])
  const read = async (path: string) => await (await r.fetch(path, { headers: { cookie: r.c.person.cookie } })).text()
  const ended = late.result._meta['com.runeditrun/approval'].id as string
  const requestPage = async () => (await read('/agents/approvals/' + ended)).replace(/ nonce="[^"]*"/g, '')
  const closed = await requestPage()
  assert.match(closed, /data-approval-state="refused"[^>]*><strong>Refused: asked with a key you stopped</)
  assert.ok(!closed.includes('data-approval-action') && !closed.includes('the person it works for'))
  await approve(ended)
  // A key that an older door stopped left its request waiting. The list closes it: it never offers a yes that can carry nothing out.
  const older = await key('Older', 'work'), left = (await r.tool('records.write', { id: 'own-4', value: 'left', idempotency_key: 'older-1' }, { token: older.token }) as any).result._meta['com.runeditrun/approval'].id
  assert.ok((await read('/agents')).includes(`data-approval-id="${left}"`))
  await r.db.batch([r.db.prepare("UPDATE agent_door_installer_grants SET revoked_at=1,revoked_by='owner' WHERE agent=?").bind(older.agent), r.db.prepare('UPDATE agent_door_agents SET revoked=1 WHERE id=?').bind(older.agent)])
  assert.ok(!(await read('/agents')).includes(`data-approval-id="${left}"`))
  assert.match(await read('/agents/approvals/' + left), /Refused: asked with a key that was stopped</)
  assert.equal((await r.person('/agents/api/approvals/' + left)).body.approval.code, 'agent_revoked')
  assert.equal(await r.db.prepare("SELECT 1 FROM test_records WHERE id='own-3'").first(), null)
  // A request that an older door left waiting says the same as soon as it is opened.
  await r.db.prepare("UPDATE agent_door_approvals SET state='pending',result=NULL,saved=json_remove(saved,'$.withdrawn') WHERE id=?").bind(ended).run()
  assert.equal(await requestPage(), closed)
  assert.equal((await stateOf(work.id)).state, 'stopped')
  assert.equal((await list(look.token)).status, 200)
  const unused = await key('Unused', 'look')
  assert.deepEqual((await stop(unused.agent)).body, { revoked: true })
  assert.equal((await list(unused.token)).status, 401)
  assert.equal((await list(`rerk_${'0'.repeat(64)}`)).status, 401)

  // The history says who made and stopped a key, paused and resumed, once for each change and never with the key.
  for (const paused of [true, true, false]) assert.equal((await r.person('/agents/api/pause', { paused })).status, 200)
  assert.equal((await stop(unused.agent)).status, 200)
  const { results: history } = await r.db.prepare(`SELECT agent,json_extract(row,'$.tool') AS tool,json_extract(row,'$.sponsor.name') AS person,row FROM agent_door_audit
    WHERE json_extract(row,'$.decision')='owner' ORDER BY sequence`).all<{ agent: string; tool: string; person: string; row: string }>()
  assert.deepEqual(history.map(row => [row.tool.replace('agent-door.', ''), row.agent]), [['agent-key.made', look.agent], ['agent-key.made', work.agent], ['agent-key.stopped', work.agent],
    ['agent-key.made', older.agent], ['agent-key.made', unused.agent], ['agent-key.stopped', unused.agent], ['agents.paused', ''], ['agents.resumed', '']])
  assert.ok(history.every(row => row.person === history[0]!.person) && !history.some(row => row.row.includes('rerk_')))
  const recent = await agents()
  for (const text of ['Agent key made', 'Agent key stopped', 'Agents paused', 'Agents resumed', `>${history[0]!.person} · Done by the owner`]) assert.ok(recent.includes(text), text)
  assert.equal((await stateOf(work.id)).last_action.tool, 'synthetic.records.write')

  // A key ends with its maker's access, and access given back does not bring it back. Only an owner makes one.
  await r.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES('own-key-owner',?,'Second Owner','owner','active',1,1)").bind(OWNER_2).run()
  const cookie = await r.signIn(OWNER_2), second = await key('Theirs', 'look', 30, cookie)
  const replace = (id: string, by?: string) => make({ replace: id, days: 7 }, by)
  assert.equal((await replace(second.id)).status, 409)
  assert.equal((await replace(unused.id)).status, 409)
  const self = await r.post(keys, { replace: look.id, days: 7 }, { authorization: `Bearer ${look.token}`, cookie: r.c.person.cookie })
  assert.equal(self.status, 403); await self.body?.cancel()
  assert.equal((await make({ replace: second.id, access: 'work', days: 7 }, cookie)).status, 400)
  assert.equal((await list(second.token)).status, 200)
  await r.db.prepare("UPDATE oa_operators SET role='member' WHERE id='own-key-owner'").run()
  assert.equal((await list(second.token)).status, 401)
  const member = await r.signIn(OWNER_2)
  assert.equal((await make({ name: 'Member', access: 'look', days: 7 }, member)).status, 403)
  assert.equal((await r.fetch('/agents/keys', { headers: { cookie: member } })).status, 403)
  await r.db.prepare("UPDATE oa_operators SET role='owner' WHERE id='own-key-owner'").run()
  assert.equal((await list(second.token)).status, 401)
  assert.equal((await stateOf(second.id)).state, 'access_ended')

  assert.equal((await replace(second.id, await r.signIn(OWNER_2))).status, 409)

  // An ordinary rule follows the agent through one winning replacement, never a name.
  const first = await key('Notes', 'work'), other = await key('Notes', 'work')
  const policyPath = '/agents/api/policy', { document } = (await r.person(policyPath)).body
  document.rules.push({ id: 'notes', class: 'standard', do: 'autonomous', agent: first.agent })
  const savedPolicy = await r.fetch(policyPath, { method: 'PUT', headers: { cookie: r.c.person.cookie, origin: r.c.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document }) })
  assert.equal(savedPolicy.status, 200); await savedPolicy.body?.cancel()
  const note = async (token: string, id: string) => (await r.tool('records.write', { id, value: 'note', idempotency_key: id }, { token }) as any).result
  assert.equal((await note(first.token, 'before')).structuredContent.value, 'note')
  const attempts = await Promise.all([replace(first.id), replace(first.id)])
  assert.deepEqual(attempts.map(reply => reply.status).sort(), [201, 409])
  const winning = attempts.find(reply => reply.status === 201)!.body, current = winning.key
  assert.ok(current.agent === first.agent && current.agent !== other.agent && current.id !== first.id)
  assert.ok(!winning.connect.claude_code.includes(current.token) && !JSON.stringify((await r.person(keys)).body).includes(current.token))
  assert.equal((await stateOf(current.id)).replaces, first.id)
  assert.equal((await stateOf(current.id)).last_action, null)
  // On return the owner can distinguish two agents with the same name, even if neither client kept the suggested name.
  const returnedPage = await read('/agents/keys')
  const rowFor = (id: string) => returnedPage.split(`data-own-key="${id}"`)[1]!.split('</li>')[0]!
  const successor = rowFor(current.id), independent = rowFor(other.id)
  assert.ok(successor.includes(`>${current.id}<`) && successor.includes(`>${first.id}<`) && successor.includes(`>${winning.connect.name}<`))
  assert.ok(independent.includes(`>${other.id}<`) && !independent.includes(first.id))
  assert.ok(successor.includes(`/agents/api/agents/${encodeURIComponent(first.agent)}/revoke`) && !successor.includes(other.id))
  assert.ok(!returnedPage.includes(current.token) && !returnedPage.includes(first.token) && !returnedPage.includes(other.token))
  assert.equal((await list(first.token)).status, 401)
  assert.equal((await note(current.token, 'after')).structuredContent.value, 'note')
  assert.equal((await note(other.token, 'independent')).resultType, 'input_required')
  assert.deepEqual((await r.person(policyPath)).body.document, document)
  assert.equal((await stop(first.agent)).status, 200)
  assert.equal((await list(current.token)).status, 401)
  assert.equal((await replace(current.id)).status, 409)
  // A restriction that existed at replacement cannot be lost when the seed later offers more.
  await r.db.prepare("INSERT INTO test_grants VALUES(?,?)").bind(other.agent, JSON.stringify(['records:read'])).run()
  const renewed = (await replace(other.id)).body.key
  await r.db.prepare('DELETE FROM test_grants WHERE agent=?').bind(other.agent).run()
  assert.equal((await r.tool('records.write', { id: 'own-5', value: 'no', idempotency_key: 'not-granted' }, { token: renewed.token }) as any).status, 403)
  assert.equal((await list(renewed.token)).status, 200)

  // Every key ends on its own date. The owner's session ended before it, so they sign in again to look.
  await r.setNow(r.c.now + 7 * DAY)
  assert.equal((await list(look.token)).status, 401)
  const returned = await r.signIn(r.c.person.email)
  assert.equal((await list(renewed.token)).status, 401)
  assert.equal((await replace(renewed.id, returned)).status, 409)
  const again = await (await r.fetch(keys, { headers: { cookie: returned } })).json() as any
  assert.equal(again.keys.find((item: any) => item.id === look.id).state, 'expired')
}
