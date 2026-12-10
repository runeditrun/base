import assert from 'node:assert/strict'
import { signJws } from '../conformance/crypto.mjs'

export async function proveAccessRevocation(r) {
  const { c } = r
  const iat = Math.floor(c.now / 1000)
  const tokenId = crypto.randomUUID(), exp = iat + 300
  const first = await r.token({ jti: tokenId, exp })
  const sibling = await r.token({ exp })
  const read = token => r.tool('records.list', {}, { token })
  const route = '/api/rer/agent-access/revoke'
  const typ = 'rer-agent-access-revocation+jwt'
  const claims = { iss: c.signer.issuer, aud: c.origin, business: c.business,
    installation_id: c.signer.installationId, token_id: tokenId, token_exp: exp, iat, exp }
  const post = token => r.post(route, { revocation: token })
  assert.equal((await read(first)).result.isError, false)
  assert.equal((await read(sibling)).result.isError, false)
  const foreign = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  for (const command of [
    await signJws(foreign.privateKey, c.signer.kid, typ, claims), first, 'invalid',
    ...await Promise.all([{ aud: c.signer.issuer }, { iss: c.origin }, { business: 'other-business' },
      { installation_id: 'other-installation' }, { iat: iat + 60 }, { exp: iat }, { exp: iat + 301 },
      { token_exp: iat }, { token_exp: 'tomorrow' }, { token_id: [] }].map(fields => r.sign(typ, { ...claims, ...fields }))),
  ]) assert.equal((await post(command)).ok, false)
  assert.equal((await read(first)).result.isError, false)
  const command = await r.sign(typ, claims)
  for (const answer of await Promise.all([post(command), post(command)])) {
    assert.equal(answer.status, 200)
    assert.deepEqual(await answer.json(), { business: c.business, installation_id: c.signer.installationId, token_id: tokenId, revoked: true })
  }
  assert.equal((await post(await r.sign(typ, { ...claims, token_exp: exp - 1 }))).ok, false)
  assert.equal((await read(first)).status, 401)
  assert.equal((await read(sibling)).result.isError, false)
}
