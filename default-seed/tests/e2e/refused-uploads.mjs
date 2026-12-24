import { loopbackFetch as fetch } from '../../scripts/base-onboarding/loopback-fetch.mjs'
import assert from 'node:assert/strict'

/** Refused uploads and valid calls in turn, on the built Worker under wrangler dev. Each refusal keeps its own answer and
 * the call after it is served: an unread body would end the connection, and a later call on it reads a plain-text 500. */
export async function refusedUploads(baseUrl, cookie, calls = 60) {
  const json = { origin: baseUrl, 'content-type': 'application/json' }, form = { 'content-type': 'application/x-www-form-urlencoded' }
  const send = (path, headers, body) => fetch(baseUrl + path, { method: 'POST', headers, body, redirect: 'manual' })
  const small = JSON.stringify({ note: 'x'.repeat(200) }), large = JSON.stringify({ note: 'x'.repeat(200_000) })
  const refused = [
    [401, () => send('/api/work', json, small)],
    [403, () => send('/api/work', { ...json, cookie, origin: 'https://other.example' }, small)],
    [401, () => send('/api/people', json, small)],
    [404, () => send('/api/unknown', json, small)],
    [404, () => send('/api/unknown', json, large)],
    [405, () => send('/app/import', form, 'name=Somebody')],
    [403, () => send('/app/people', form, 'name=Somebody')],
  ]
  const valid = [
    [200, () => fetch(baseUrl + '/health')],
    [202, () => send('/api/work', { ...json, cookie }, '{}')],
    [200, () => fetch(baseUrl + '/api/public/feed')],
  ]
  for (let i = 0; i < calls; i++) {
    const list = i % 2 ? valid : refused, [status, call] = list[(i >> 1) % list.length], answer = await call(), text = await answer.text()
    assert.equal(answer.status, status, `call ${i} answered ${answer.status}: ${text.slice(0, 120)}`)
  }
  return { calls, broken: 0 }
}
