import assert from 'node:assert/strict'
import { autonomousPolicy } from '../conformance/crypto.mjs'
import { ownAiHeld, ownAiHeldSql } from '../own-ai.ts'
import { runtime } from './runtime.mjs'

/** Pause and Stop hold the AI an app runs by itself, inside its own write too, until a Resume or the owner's word on that one Stop. */
export async function proveOwnAi() {
  const r = await runtime({ ownAi: true })
  try {
    const link = r.c.signer
    const page = async () => await (await r.fetch('/agents', { headers: { cookie: r.c.person.cookie } })).text()
    const writes = async () => {
      const held = await ownAiHeldSql(r.db, link)
      return (await r.db.prepare(`INSERT INTO test_sent(id) SELECT ? WHERE NOT ${held.sql}`).bind('own-ai', ...held.bindings).run()).meta.changes === 1
    }
    const heldBy = async by => {
      assert.equal((await ownAiHeld(r.db, link))?.by ?? null, by)
      assert.equal(await writes(), by === null, `the app's own write while held by ${by}`)
      assert.ok((await page()).includes(by ? `Its own AI stands still &lt;${by}&gt;.` : 'Its own AI works.'))
    }
    const signed = async paused => assert.equal((await r.adopt(autonomousPolicy(), { paused })).status, 200)
    const stop = async () => assert.equal((await r.settings({ detached: true })).status, 200)
    const named = html => /name="stop" value="([^"]+)"/.exec(html)?.[1]
    const goOn = stop => r.person('/agents/api/own-ai', { stop })

    await heldBy(null)
    await signed(true); await heldBy('business')
    await r.db.prepare("UPDATE agent_door_state SET envelope=json_set(envelope,'$.exp',1)").run(); await heldBy('business')
    await signed(false); await heldBy(null)
    for (const [paused, by] of [[true, 'here'], [false, null]]) { await r.person('/agents/api/pause', { paused }); await heldBy(by) }

    // After a Stop the owner goes on here, for that Stop and the pause it came with.
    await signed(true); await stop(); await heldBy('stopped')
    const first = named(await page())
    assert.equal((await goOn(first)).status, 200); await heldBy(null)
    assert.doesNotMatch(await page(), /Agents are on\.|Paused in Business/)
    await signed(false); await heldBy(null)
    await signed(true); await heldBy('stopped')
    assert.equal((await goOn(first)).status, 409, 'the yes to an earlier Stop')
    await heldBy('stopped')
    assert.equal((await goOn(named(await page()))).status, 200); await heldBy(null)
    assert.equal((await r.person('/__stop', {})).status, 200); await heldBy('stopped')
  } finally { await r.close() }
}
