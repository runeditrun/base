import { loopbackFetch as fetch } from '../../scripts/base-onboarding/loopback-fetch.mjs'
import assert from 'node:assert/strict'
import { checkDoor } from './import-door-conformance.mjs'
import { applyDoor, door, finishDoor, planPeople, uploadPeople } from '../local-journey/import-door.mjs'

// Exercise the default and an explicit disable using the same signed-grant entry as Business.
export async function businessImportSigner() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const kid = 'local-business', issuer = 'https://business.example.test', installationId = 'reference-import'
  const publicKey = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  return {
    bindings: { RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
      RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: publicKey }) },
    // Run Edit Run's app.verify_owner read, signed as the platform's signRerGrant signs it.
    async status(baseUrl, email, fields = {}, { key = pair.privateKey, keyId = kid, authorization } = {}) {
      const now = Math.floor(Date.now() / 1000)
      const payload = { v: 1, iss: issuer, aud: baseUrl, installationId, email, jti: crypto.randomUUID(),
        iat: now, exp: now + 120, action: 'owner-claim-status', ...fields }
      const data = encode({ alg: 'ES256', typ: 'rer-import-grant+jwt', kid: keyId }) + '.' + encode(payload)
      const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(data))
      const response = await fetch(baseUrl + '/api/rer/owner-claim-status', { method: 'POST', body: '{}', headers: {
        authorization: authorization ?? 'Bearer ' + data + '.' + Buffer.from(signature).toString('base64url'), 'content-type': 'application/json' } })
      return { status: response.status, body: await response.json(), jti: payload.jti, door: response.headers.get('rer-owner-claim-door') }
    },
    async upload(baseUrl, email) {
      const now = Math.floor(Date.now() / 1000)
      const payload = { v: 1, iss: issuer, aud: baseUrl, installationId, email, jti: crypto.randomUUID(),
        iat: now, exp: now + 60, action: 'uploads', namespace: 'people', maxBytes: 2048, maxChunks: 1, maxRecords: 1 }
      const data = encode({ typ: 'rer-import-grant+jwt', alg: 'ES256', kid }) + '.' + encode(payload)
      const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, Buffer.from(data))
      const bytes = Buffer.from('[]')
      const hash = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')
      return fetch(baseUrl + '/api/rer/import/uploads', { method: 'POST', headers: {
        authorization: 'Bearer ' + data + '.' + Buffer.from(signature).toString('base64url'), 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'people.json', bundleSha256: hash, totalBytes: bytes.length,
          totalChunks: 1, index: 0, chunkSha256: hash, base64: bytes.toString('base64') }) })
    },
  }
}

/** One core flow on the real migrated, newly claimed default Worker. */
export async function freshSeedImportDoor({ baseUrl, cookie, signedUpload }) {
  const call = (path, body, headers = {}) => fetch(baseUrl + path, {
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json', ...headers },
  })
  const request = (action, body) => call('/api/operator/import/' + action, body)
  const anonymous = await request('plan', {})
  assert.equal((await fetch(baseUrl + '/api/operator/import/plan', { method: 'POST', headers: { origin: baseUrl, 'content-type': 'application/json' }, body: '{}' })).status, 401)
  assert.equal((await call('/api/operator/import/plan', {}, { origin: 'https://cross-origin.example' })).status, 403)
  assert.equal(anonymous.status, 400, 'an authenticated empty request reaches the actual door validation')
  const nativeSnapshot = async () => {
    const response = await call('/api/operator/import-export')
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.equal((await signedUpload()).status, 200, 'standing Business grant admitted before the first settings read')
  assert.equal((await (await call('/api/operator/import-settings')).json()).enabled, true, 'a fresh installation accepts signed Business grants')
  assert.equal((await call('/api/operator/import-settings', { enabled: false })).status, 200)
  assert.equal((await signedUpload()).status, 404, 'a new valid grant respects an explicit disable')
  const before = await nativeSnapshot()
  assert.deepEqual(before, [], 'the default seed begins with no people')
  const records = [
    { ref: 'door-alice', name: 'Alice Chen', email: 'alice.chen@example.test', details: { team: 'Customer support' } },
    { ref: 'door-sam', name: 'Sam Okafor', email: 'sam.okafor@example.test', details: { team: 'Operations' } },
  ]
  await checkDoor({ request, bytes: Buffer.from(JSON.stringify(records)), name: 'people.json', nativeSnapshot,
    assertApplied(_before, after, report) {
      assert.deepEqual(after.sort((a, b) => a.ref.localeCompare(b.ref)), records)
      assert.equal(report.counts.present, records.length)
    },
    assertUndone(initial, after) { assert.deepEqual(after, initial) },
  })
  // A catch-up replacing every record of one multi-chunk (~2 MB) owner plan,
  // then undo of both: each replaced record's guard names that owner plan.
  const owner = async (_method, path, body) => { const response = await call(path, body); return { status: response.status, json: await response.json() } }
  const bulk = revision => Array.from({ length: 200 }, (_, i) => ({ ref: `bulk-${i}`, name: `Bulk ${i}`,
    email: `bulk${i}@example.test`, details: { revision, notes: `${revision} ${i} `.repeat(200) } }))
  const sorted = people => people.sort((a, b) => a.ref.localeCompare(b.ref))
  const initial = await planPeople(owner, 'bulk.json', bulk('first'))
  await finishDoor(owner, 'apply', initial)
  const catchup = await planPeople(owner, 'bulk.json', bulk('second'), true)
  await finishDoor(owner, 'apply', catchup)
  assert.deepEqual(sorted(await nativeSnapshot()), sorted(bulk('second')))
  const covered = await door(owner, 'undo', { planId: initial.planId })
  assert.deepEqual([covered.status, covered.json.error, covered.json.details.undoFirst], [409, 'import_superseded', [catchup.planId]], 'the refusal names the newer file to undo first')
  // The older file once more: refused by name as it is, and as a catch-up it
  // keeps what the newer file changed and says so.
  const repeated = await applyDoor(owner, initial)
  assert.deepEqual([repeated.status, repeated.json.error, repeated.json.details.undoFirst], [409, 'import_superseded', [catchup.planId]])
  const older = await planPeople(owner, 'bulk.json', bulk('first'), true)
  assert.deepEqual(older.summary, { sourceRecords: 200, created: 0, updated: 0, unchanged: 0, gone: 0, kept: 200 })
  assert.deepEqual(older.newer.files.map(file => file.planId), [catchup.planId])
  await finishDoor(owner, 'apply', older)
  assert.deepEqual(sorted(await nativeSnapshot()), sorted(bulk('second')))
  await finishDoor(owner, 'undo', older)
  await finishDoor(owner, 'undo', catchup)
  assert.deepEqual(sorted(await nativeSnapshot()), sorted(bulk('first')))
  // The older file is undone while a newer one stands: the newer file still
  // reconciles, and a record the undo took away can come in again.
  const later = await planPeople(owner, 'later.json', records, true)
  await finishDoor(owner, 'apply', later)
  await finishDoor(owner, 'undo', initial)
  assert.deepEqual(sorted(await nativeSnapshot()), records)
  const report = await door(owner, 'reconcile', { planId: later.planId })
  assert.deepEqual([report.status, report.json.ok, report.json.counts.present, report.json.counts.explained], [200, true, records.length, 200])
  const again = await planPeople(owner, 'again.json', [...records, bulk('third')[0]], true)
  assert.deepEqual(again.summary, { sourceRecords: 3, created: 1, updated: 0, unchanged: 2, gone: 0 })
  assert.equal((await door(owner, 'undo', { planId: again.planId })).json.state, 'cancelled')
  await finishDoor(owner, 'undo', later)
  assert.deepEqual(await nativeSnapshot(), before)
  // Ordinary words that hold a link's credential, or only look like one, never stop the other records.
  const person = (ref, note) => ({ ref, name: ref, email: `${ref}@example.test`, details: { note } })
  const plain = person('plain', '// agree @sam'), leftOut = person('nested', 'https://shop.example.test/r?next=%2Freset%3Ftoken%3Dabcdef123')
  const mixed = await planPeople(owner, 'notes.json', [plain, person('linked', 'https://shop.example.test/?token=abcdef123'), leftOut], false, 1)
  assert.deepEqual(mixed.diagnostics.filter(item => item.sourceId).map(item => [item.code, item.sourceId]),
    [['CREDENTIAL_REMOVED', 'linked'], ['CREDENTIAL_RECORD_LEFT_OUT', 'nested']])
  assert.equal(JSON.stringify(mixed).includes('abcdef123'), false)
  await finishDoor(owner, 'apply', mixed)
  assert.deepEqual(sorted(await nativeSnapshot()), [person('linked', 'https://shop.example.test/'), plain])
  await finishDoor(owner, 'undo', mixed)
  // Somebody asks to be erased, and the next export of the old service still
  // holds them: they stay out, everybody else comes in, and the answer counts
  // them without naming them. The file is large enough that its saved plan does
  // not fit one database call: the erasure finishes all the same.
  const long = Array.from({ length: 10 }, (_, i) => ({ ref: `long-${i}`, name: `Long ${i}`, email: `long${i}@example.test`, details: { notes: `${i} regional notice `.repeat(46_000) } }))
  const erased = { ref: 'door-rosa', name: 'Rosa Quill', email: 'rosa.quill@example.test', details: { sourceUserId: 'U-ROSA' } }
  const reacted = users => ({ ...records[0], details: { ...records[0].details, reactions: [{ name: 'wave', users }] } })
  const holding = [reacted(['U-ROSA', 'U-SAM']), records[1], erased, ...long]
  const held = await planPeople(owner, 'held.json', holding)
  await finishDoor(owner, 'apply', held)
  const erasing = await call('/api/people/door-rosa/erasure', { confirmation: 'erase door-rosa' })
  assert.ok([200, 202].includes(erasing.status), await erasing.text())
  const [remaining, newcomer] = [[reacted(['U-SAM']), records[1], ...long], { ref: 'door-noor', name: 'Noor Haddad', email: 'noor.haddad@example.test', details: {} }]
  let people
  for (let attempt = 0; attempt < 100; attempt++) {
    people = sorted(await nativeSnapshot())
    if (people.length === remaining.length) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.deepEqual(people, remaining)
  const moved = { ...records[1], details: { team: 'Field service' } }
  const next = await door(owner, 'plan', { uploadId: await uploadPeople(owner, 'next.json', [holding[0], moved, erased, ...long, newcomer]), catchup: true })
  assert.equal(next.status, 200, JSON.stringify(next.json))
  assert.deepEqual(next.json.summary, { sourceRecords: remaining.length + 1, created: 1, updated: 1, unchanged: remaining.length - 1, gone: 0, leftOut: 1 })
  assert.deepEqual(next.json.leftOut, { records: 1, reason: '1 record in this file belongs to somebody whose data was erased here. It was left out, and the uploaded file was not kept.' })
  assert.doesNotMatch(JSON.stringify(next.json), /door-rosa|rosa\.quill|Rosa Quill|U-ROSA/)
  await finishDoor(owner, 'apply', next.json)
  const current = sorted([remaining[0], moved, ...long, newcomer])
  assert.deepEqual(sorted(await nativeSnapshot()), current)
  // The file from before the erasure once more: the erased person stays out, and
  // what the newer file changed stays as it is.
  const heldAgain = await door(owner, 'plan', { uploadId: await uploadPeople(owner, 'held.json', holding), catchup: true })
  assert.equal(heldAgain.status, 200, JSON.stringify(heldAgain.json))
  assert.deepEqual(heldAgain.json.summary, { sourceRecords: remaining.length, created: 0, updated: 0, unchanged: remaining.length - 1, gone: 1, kept: 1, leftOut: 1 })
  assert.deepEqual(heldAgain.json.newer.files, [{ planId: next.json.planId, name: null }])
  await finishDoor(owner, 'apply', heldAgain.json)
  assert.deepEqual(sorted(await nativeSnapshot()), current)
  await finishDoor(owner, 'undo', heldAgain.json)
  await finishDoor(owner, 'undo', next.json)
  const only = await door(owner, 'plan', { uploadId: await uploadPeople(owner, 'only.json', [erased]), catchup: true })
  assert.deepEqual([only.status, only.json.error, only.json.details.leftOut], [409, 'source_erased', 1])
  assert.deepEqual(sorted(await nativeSnapshot()), remaining, 'a file of only erased people changes nothing')
  await finishDoor(owner, 'undo', held)
  assert.deepEqual(await nativeSnapshot(), before)
  const settings = await (await call('/api/operator/import-settings')).json()
  assert.equal(settings.enabled, false, 'owner flow works while Business grants are disabled')
  const revoked = await call('/api/operator/import-settings', { enabled: true, revokedKids: ['retired-test-key'] })
  assert.equal(revoked.status, 200)
  await call('/api/operator/import-settings', { enabled: false })
  const reenabled = await (await call('/api/operator/import-settings', { enabled: true })).json()
  assert.deepEqual(reenabled.revokedKids, ['retired-test-key'], 're-enabling Business never unrevokes a signing key')
  await call('/api/operator/import-settings', { enabled: false })
  assert.equal((await call('/api/rer/import/plan', {})).status, 404)
  const history = await (await call('/api/operator/import-history')).json()
  assert.equal(history.history.length, 9)
  for (const job of history.history) {
    assert.equal(job.state, 'undone')
    assert.match(job.caption, /approved by/)
  }
  assert.equal((await call('/app/import')).status, 200)
  assert.equal((await call('/api/people/imports', { label: 'old', people: records })).status, 404, 'the older importer has been removed')
  return { conformance: 'PASS', people: records.length, undo: 'undone', businessEnabled: false }
}
