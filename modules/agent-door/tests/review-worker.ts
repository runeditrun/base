import { createAgentDoor, operatorAuthPeople, reviewedSnapshot, reviewGuard, ToolRefusal } from '../index.ts'

// This seed has a network session service and one native item. Both IDs come
// from the original invocation. The external service supplies only the value.
async function refresh(db: D1Database) {
  const item = await db.prepare('SELECT * FROM items WHERE id=1').first<{ review: string; decision: string; revision: number }>()
  const snapshot = item && await reviewedSnapshot(db, item.review, item.decision)
  if (!item || !snapshot) return Response.json({ code: 'not_reviewed' }, { status: 409 })
  const value = await (await fetch('https://edge.invalid/read')).text()
  const guard = reviewGuard(snapshot)
  const [write] = await db.batch([
    db.prepare(`UPDATE items SET value=?, revision=revision+1
      WHERE id=1 AND review=? AND decision=? AND revision=? AND ${guard.sql}`)
      .bind(value, item.review, item.decision, item.revision, ...guard.bindings),
    db.prepare('INSERT INTO receipts(revision,value) SELECT ?,? WHERE changes()=1').bind(item.revision + 1, value),
  ])
  return Response.json({ changes: write.meta.changes }, { status: write.meta.changes ? 200 : 409 })
}

export default {
  async fetch(request: Request, { OLD: db }: { OLD: D1Database }) {
    const { origin, pathname } = new URL(request.url)
    const operators = operatorAuthPeople({ db, async session(req) {
      return (await fetch('https://edge.invalid/session', { headers: req.headers })).json()
    } })
    const door = createAgentDoor({
      db, origin, trust: null, seed: 'synthetic', name: 'Synthetic', specialist: 'operations',
      people: { ...operators, async person(id) {
        const active = await fetch('https://edge.invalid/active/' + encodeURIComponent(id))
        return active.ok ? operators.person(id) : null
      } },
      now: () => Date.parse('2026-11-02T00:00:00.000Z'),
      tools: [{
        name: 'synthetic.items.create', title: 'Create item', description: 'Create one item.',
        scope: 'items:write', readOnly: false, classes: ['standard'], clauses: ['BASE-AGENT-009'],
        inputSchema: { type: 'object', properties: {} }, outputSchema: { type: 'object' },
        classify: () => [{ class: 'standard', facts: { measure: 1 } }], summary: () => ({ target: { id: '1' } }),
        async run() {
          await db.prepare("INSERT INTO items(id,revision,value) VALUES(1,0,'original')").run()
          return { result: { id: 1 }, undo: 1 }
        },
        async undo(id, ctx) {
          if (ctx.person.id !== 'owner') throw new ToolRefusal('owner_only', 'Owner required.')
          await db.prepare('DELETE FROM items WHERE id=?').bind(id).run()
          ctx.emit('item.undone', 'synthetic://items/1')
        },
      }],
      async onEvent(event) { await db.prepare('INSERT INTO callbacks(id) VALUES(?)').bind(event.id).run() },
    })
    try {
      if (pathname === '/create') {
        const result = await door.invoke('synthetic.items.create', { idempotency_key: 'one' }, {
          person: { id: 'owner' }, agent: { id: 'synthetic-agent-2', name: 'Synthetic' }, scopes: ['items:write'],
        })
        if (result.review) await db.prepare('UPDATE items SET review=?,decision=? WHERE id=1 AND review IS NULL')
          .bind(result.review.id, result.decision!.id).run()
        return Response.json(result)
      }
      if (pathname === '/refresh') return await refresh(db)
      return await door.handle(request) ?? new Response(null, { status: 404 })
    } catch (cause) {
      return Response.json({ error: String(cause) }, { status: 500 })
    }
  },
}
