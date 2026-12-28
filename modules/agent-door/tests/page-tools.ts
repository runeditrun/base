import { defineTool, heldCallErasure, outsideTool, ToolRefusal, type ToolDefinition } from '../index.ts'

const text = { type: 'string', minLength: 1 }
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object' as const, properties, required, additionalProperties: false })

/** What this tool meets at one step of a letter: a refusal of its own, or a crash. The person can be erased just then. */
async function fault(db: D1Database, step: string) {
  const saved = (await db.prepare('SELECT value FROM test_records WHERE id=?').bind('fault:' + step).first<{ value: string }>())?.value
  if (!saved) return
  const { code, message, erase, untrusted, uncertain, unclear, ...details } = JSON.parse(saved)
  if (unclear) details.uncertain = true
  if (erase) await db.batch(heldCallErasure(db, [erase]))
  throw code ? new ToolRefusal(code, message, details, { untrusted, uncertain }) : new Error(message)
}
const first = (file: unknown) => String(file).slice(0, 200).split('\n')[1]?.split(',')[0] ?? ''

/** A read with a filter and a write with nested fields, a reference and a union. */
export const pageTools = (db: D1Database): ToolDefinition[] => [
  // Lists sign-ups. Its forms are records too: `form` is open, and `form:<time>` closed since then. Without one it says nothing of forms.
  outsideTool('synthetic', ['BASE-AGENT-002'], async ({ since, limit }) => {
    const { results } = await db.prepare("SELECT id,value FROM test_records WHERE value LIKE 'signed-up:%' OR value LIKE 'form%'").all<{ id: string; value: string }>()
    const [events, forms] = ['signed-up:', 'form'].map(kind => results.filter(({ value }) => value.startsWith(kind)))
    const listed = events!.map(({ id, value }) => ({ id, kind: 'signed_up', at: value.slice(10), waits: true, open: { tool: 'synthetic.records.list', args: {} } })).filter(({ at }) => at >= since).slice(0, limit)
    return forms!.length ? { events: listed, closed: forms!.filter(({ value }) => value !== 'form').map(({ id, value }) => ({ id, since: value.slice(5) })) } : listed
  }),
  defineTool({ name: 'synthetic.pages.find', title: 'Find pages', description: 'Find saved pages.', scope: 'records:read', readOnly: true,
    inputSchema: object({ q: text, limit: { type: 'integer', minimum: 1, maximum: 50 } }, []), outputSchema: object({ pages: { type: 'array', items: text } }),
    classes: ['standard'], clauses: ['BASE-AGENT-002'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
    async run(args) {
      const { results } = await db.prepare('SELECT id FROM test_records WHERE instr(id,?)>0 ORDER BY id').bind(args.q ?? '').all<{ id: string }>()
      return { result: { pages: results.map(page => page.id) } }
    } }),
  defineTool({ name: 'synthetic.pages.save', title: 'Save page', description: 'Save one page.', scope: 'records:write', readOnly: false,
    inputSchema: { ...object({ id: text, copy: object({ headline: { type: 'string', maxLength: 20 }, offer: { $ref: '#/$defs/link' } }),
      contact: { oneOf: [object({ kind: { const: 'email' }, address: { type: 'string', format: 'email' } }), object({ kind: { const: 'phone' }, number: text })] },
      note: text }, ['id', 'copy']), $defs: { link: object({ href: { type: 'string', format: 'uri' }, label: text }) } },
    outputSchema: object({ id: text }), classes: ['standard'], clauses: ['BASE-AGENT-002'], summary: args => ({ target: { id: String(args.id) } }),
    classify: () => [{ class: 'standard', facts: { measure: 1 } }],
    ownerPreview({ id, copy, contact, note }) {
      if (contact || !note) return null
      const { headline, offer } = copy as { headline: string; offer: { label: string; href: string } }
      return { action: 'Save page', preview: { kind: 'article', title: headline, summary: offer.label, markdown: String(note) },
        notices: [String(id), offer.href] }
    },
    async run(args) {
      await db.prepare("INSERT INTO test_records(id,value,version) VALUES(?,'saved',1)").bind(args.id).run()
      return { result: { id: args.id } }
    } }),
  // Two ways to describe a reply: its words as `text`, and, as older tools do, as one more item. `chat` is a record id.
  ...(['replies.send', 'replies.legacy'] as const).map(name => defineTool({ name: 'synthetic.' + name, title: 'Send a reply', description: 'Send one reply to a customer.', scope: 'records:write', readOnly: false,
    inputSchema: object({ chat: text, customer: text, body: text }), outputSchema: object({ id: text }), classes: ['external'], clauses: ['BASE-AGENT-006'],
    summary: ({ chat, customer, body }) => {
      const label = `Widget chat: ${customer} (${chat})`
      return name === 'replies.send' ? { target: { id: String(chat), name: String(customer) }, text: String(body), items: [label] }
        : { target: { id: String(chat), name: String(customer) }, items: [label, 'Channel: website', String(body)] }
    },
    // With an audience on record it is a public post, and as many people as follow then read it.
    classify: async () => {
      const followers = (await db.prepare("SELECT version FROM test_records WHERE id='audience'").first<{ version: number }>())?.version
      return [{ class: 'external', facts: followers ? { measure: followers, counterparty: 'public' } : { measure: 1, counterparty: 'known' } }]
    },
    // The older one lets the agent read all that the owner reads.
    ...(name === 'replies.legacy' ? { summaryForAgent: true, untrusted: true } : {}),
    // The desk has one revision for all its chats, so a reply names the chat it rests on.
    ...(name === 'replies.send' ? { revision: async () => (await db.prepare('SELECT count(*) AS n FROM test_sent').first<{ n: number }>())!.n,
      reads: async ({ chat }) => ({ 'the chat': await db.prepare('SELECT value,version FROM test_records WHERE id=?').bind(chat).first() }),
      async ownerPreview({ chat, customer, body }) {
        const notice = await db.prepare("SELECT value FROM test_records WHERE id=?").bind('notice:' + chat).first<string>('value')
        return { action: 'Send', preview: { kind: 'reply', to: [String(customer)], subject: 'Widget chat ' + chat, text: String(body) },
          notices: notice ? [notice] : [], guard: { sql: '(SELECT value FROM test_records WHERE id=?) IS ?', bindings: ['notice:' + chat, notice] } }
      },
      async reconcile(ctx) {
        const chat = await db.prepare('SELECT saved FROM test_effects WHERE id=?').bind(ctx.operationId).first<string>('saved')
        return chat ? { result: { id: chat } } : 'nothing'
      } } satisfies Partial<ToolDefinition> : {}),
    async run({ chat, customer }, ctx) {
      const write = db.prepare('INSERT INTO test_sent(id) VALUES(?)').bind(chat)
      if (ctx.approvalBatch) await ctx.approvalBatch(write, [db.prepare('INSERT INTO test_effects(id,saved) VALUES(?,?)').bind(ctx.operationId, chat)])
      else await write.run()
      return { result: { id: chat }, resources: [{ uri: `synthetic://reply/${chat}`, name: `Reply to ${customer}` }, { uri: `${ctx.origin}/replies/${chat}`, name: `Reply to ${customer}` }] }
    } })),
  // Declares its new ways of writing to customers. Whether somebody wrote first is read from the tool's own records.
  defineTool({ name: 'synthetic.letters.send', title: 'Send a letter', description: 'Send one letter to a customer.', scope: 'records:write', readOnly: false,
    inputSchema: object({ id: text, to: text, body: text }), outputSchema: object({ id: text }), classes: ['external'], clauses: ['BASE-AGENT-006'],
    summary: ({ id, to, body }) => ({ target: { id: String(id), name: String(to) }, ...(String(to).includes('@') ? { recipients: String(to).split('; ') } : {}), text: String(body) }),
    // A letter can be for a day: it is of no use after that, and says so once the day before it has passed.
    ends: ({ id }) => db.prepare('SELECT value FROM test_records WHERE id=?').bind('ends:' + id).first<string>('value'),
    notice: ({ id }) => db.prepare('SELECT value FROM test_records WHERE id=?').bind('beside:' + id).first<string>('value'),
    async classify() {
      await fault(db, 'classify')
      return [{ class: 'external', facts: { measure: 1, counterparty: 'new' } }]
    },
    standing: {
      words: { 'synthetic.letters.first': 'Agents may send a first letter to somebody who never wrote to us.', 'synthetic.letters.reply': 'Agents may answer somebody who wrote to us first.' },
      async kind({ to }) {
        const known = (await db.prepare('SELECT value FROM test_records WHERE id=?').bind(to).first<{ value: string }>())?.value
        return known === 'agreed' ? null : known === 'wrote-first' ? 'synthetic.letters.reply' : 'synthetic.letters.first'
      },
    },
    async run({ id, to, body }, ctx) {
      await fault(db, 'run')
      const at = /^For (\S+Z)/.exec(String(body))?.[1]
      // A letter that left is found again and not sent twice.
      if (await db.prepare('SELECT 1 FROM test_sent WHERE id=?').bind(id).first()) { await fault(db, 'sent'); return { result: { id } } }
      const { sql, values } = ctx.standing ?? { sql: '1', values: [] }
      const written = await db.prepare(`INSERT INTO test_sent(id) SELECT ? WHERE ${sql}`).bind(id, ...values).run()
      if (!written.meta.changes) throw new ToolRefusal('conflict', 'Synthetic refusal: not sent.')
      await fault(db, 'sent')
      return { result: { id }, ...(String(to).includes('@') ? { did: `Posted to ${to}\n at nine.` } : {}), ...(at ? { planned: { at, stop: `${ctx.origin}/letters/${id}` } } : {}) }
    } }),
  defineTool({ name: 'synthetic.leads.import', title: 'Import leads', description: 'Import a CSV file of leads.', scope: 'records:write', readOnly: false,
    inputSchema: object({ id: text, file: { type: 'string', minLength: 1, maxLength: 20_000_000 } }), outputSchema: object({ id: text, lines: { type: 'integer' }, first: { type: 'string' } }),
    classes: ['standard'], clauses: ['BASE-AGENT-002'],
    summary: ({ id, file }) => ({ target: { id: String(id), email: first(file) }, items: ['Import a lead file', `Starts with ${first(file)}`] }),
    classify: () => [{ class: 'standard', facts: { measure: 1 } }],
    async run({ id, file }) {
      if (String(file).includes('refuse-me')) throw new ToolRefusal('conflict', 'Synthetic refusal: conflict.')
      await db.prepare("INSERT INTO test_records(id,value,version) VALUES(?,?,1)").bind(id, String(file).length).run()
      return { result: { id, lines: String(file).split('\n').length - 1, first: first(file) } }
    } }),
]
