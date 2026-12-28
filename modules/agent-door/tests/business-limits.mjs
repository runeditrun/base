import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { limitedPolicy, readLimits, takeLimits } from '../../business-access/limits.ts'
import { beginAsking } from '../../business-access/begin.ts'
import { autonomousPolicy, policyEnvelope } from '../conformance/crypto.mjs'
import { runtime } from './runtime.mjs'

/** A Business that may only ask limits the owner's agents by its last rules. A Stop or Pause that comes alone, because the tool has not
 * proved itself, takes none of them away, also when the owner starts the agents again before the proof is back. */
export async function proveBusinessLimits() {
  const r = await runtime({ paired: false })
  try {
    const { db, c } = r, { issuer, installationId, kid } = c.signer
    await db.prepare((await readFile(new URL('../../business-access/schema/business-access.sql', import.meta.url), 'utf8')).replace(/--.*\n/g, ' ').replace(/\s+/g, ' ')).run()
    const publicKeys = { [kid]: await crypto.subtle.exportKey('jwk', c.ring.publicKey) }
    const ask = { mode: 'ask', carriesWords: false, since: Date.now(), link: { RER_OWNER_CLAIM_INSTALLATION_ID: installationId }, trust: { issuer, installationId, appOrigin: c.origin, publicKeys } }
    await beginAsking({ db, ask, now: Date.now })
    const options = { db, origin: c.origin, seed: 'synthetic', tools: [{ name: 'mail.send', scope: 'mail:write', classes: ['external'] }] }, rt = { options, tools: options.tools, now: Date.now }
    let signed = 0
    const take = async (document, more) => {
      const { payload } = await policyEnvelope(c, document, more), claims = { ...payload, iat: Math.floor(Date.now() / 1000) + signed++, ...more }
      const response = await takeLimits(rt, ask, await r.sign('rer-agent-policy+jwt', claims))
      assert.equal(response.status, 200, await response.clone().text())
      c.seq = claims.seq; if (claims.revision !== null) c.revision = claims.revision
    }
    const paused = async () => (await db.prepare('SELECT local_paused FROM agent_door_state WHERE id=1').first('local_paused')) ?? 0
    const start = () => db.prepare('UPDATE agent_door_state SET local_paused=0 WHERE id=1').run()
    const sends = async () => (await limitedPolicy(options, await readLimits(db)).decide({ tool: 'mail.send', args: {}, policy: { classes: [] }, classes: [{ class: 'external', facts: {} }] },
      { agent: { id: 'own:synthetic', specialist: null } })).decision
    const noSends = { ...autonomousPolicy(), rules: [{ id: 'none', class: 'external', do: 'blocked' }, ...autonomousPolicy().rules] }

    await take(noSends); assert.equal(await sends(), 'deny')
    const { revision } = c
    await take(null, { paused: true, revision }); assert.equal(await paused(), 2)
    await start(); assert.equal(await sends(), 'deny', 'Pause alone leaves the rules')
    // Other rules under the same number, once the proof is back. They start no pause that the owner has ended.
    await take(autonomousPolicy(), { paused: true, seq: c.seq }); assert.deepEqual([await sends(), await paused()], ['allow', 0])
    await take(noSends); assert.equal(await sends(), 'deny')
    // A Business without rules names no revision: its word leaves none here.
    await take(null, { paused: true, revision: null }); await start(); assert.equal(await sends(), 'allow')
  } finally { await r.close() }
}
