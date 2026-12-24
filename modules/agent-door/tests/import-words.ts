import assert from 'node:assert/strict'
import { ownerClaimStatusResponse } from '../../demo/owner-claim-status.mjs'
import { importDoorSchema } from '../../import-kit/src/door/schema.ts'
import { autonomousPolicy, signJws } from '../conformance/crypto.mjs'
import { importSection } from '../import-switch.ts'
import type { Runtime } from '../types.ts'
import { runtime } from './runtime.mjs'

/** A linked app that takes no records in tells neither its owner nor the Business that imports are open. One that does tells both. */
export async function checkImportWords() {
 const r = await runtime({ pages: true })
 try {
  assert.equal((await r.adopt(autonomousPolicy())).status, 200)
  const { issuer, installationId, kid, privateKey } = r.c.signer, email = r.c.person.email, path = '/api/rer/owner-claim-status'
  const env = { DB: r.db, OWNER_EMAIL: email, RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_APP_ORIGIN: r.c.origin,
   RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: await crypto.subtle.exportKey('jwk', r.c.ring.publicKey) }) }
  const status = async (importDoor?: { enabled: { sql: string } }) => {
   const iat = Math.floor(Date.now() / 1000)
   const grant = await signJws(privateKey, kid, 'rer-import-grant+jwt', { v: 1, iss: issuer, aud: r.c.origin, installationId, email, jti: crypto.randomUUID(), iat, exp: iat + 120, action: 'owner-claim-status' })
   const response = await ownerClaimStatusResponse(new Request(r.c.origin + path, { method: 'POST', headers: { Authorization: `Bearer ${grant}`, 'Content-Type': 'application/json' }, body: '{}' }), env, importDoor && { importDoor: () => importDoor })
   const body = await response.json() as { importDoor: { enabled: boolean } }
   assert.equal(response.status, 200, JSON.stringify(body))
   return [body.importDoor.enabled, response.headers.get('rer-import-switch')]
  }
  const shown = async () => /data-imports="(\w+)"/.exec(await (await r.fetch('/agents', { headers: { cookie: r.c.person.cookie } })).text())?.[1]
  const turn = async (to: string) => assert.equal((await r.person('/agents/api/imports/' + to, {})).status, 200)

  assert.deepEqual([await shown(), await status()], [undefined, [false, null]])
  assert.deepEqual(await status({ enabled: { sql: '0' } }), [true, 'open'], 'a door of the seed that it names itself')
  // An "off" from before stays visible, with the way back.
  await turn('off')
  assert.deepEqual([await shown(), await status()], ['off', [false, 'off']])
  await turn('on')
  assert.deepEqual([await shown(), await status()], [undefined, [false, null]])
  // The option or a marked call is enough for the owner's switch.
  const app = { tools: [], options: { trust: {}, db: r.db } }
  for (const [part, there] of [[{}, false], [{ tools: [{ imports: true }] }, true], [{ options: { ...app.options, imports: {} } }, true]] as const)
   assert.equal((await importSection({ ...app, ...part } as unknown as Runtime)).includes('data-imports="open"'), there)

  await r.db.prepare(importDoorSchema.find(sql => sql.includes('CREATE TABLE IF NOT EXISTS ik_door_settings'))!).run()
  assert.deepEqual([await shown(), await status()], ['open', [true, 'open']])
  await turn('off')
  assert.deepEqual([await shown(), await status()], ['off', [false, 'off']])
 } finally { await r.close() }
}
