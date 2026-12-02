// Run from the Uptime checkout at fc3b8a7, immediately after rer dev --detach --json.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const [readyFile, mode] = process.argv.slice(2)
assert.ok(readyFile && (mode === undefined || mode === '--readback'), 'Usage: node PROOF.mjs PRIVATE_READY_FILE [--readback]')
const { chromium } = createRequire(resolve('package.json'))('playwright')
const events = (await readFile(readyFile, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
const ready = events.find(event => event.event === 'ready')
assert.ok(ready, 'The local dev server must be ready')
const origin = new URL(ready.url).origin
assert.equal(new URL(origin).hostname, '127.0.0.1')
assert.equal(new URL(ready.openUrl).origin, origin)
const company = 'Northline Cooperative', email = 'operations@northline.example', name = 'Morgan Lee'
const monitor = 'Northline nightly backup'
const browser = await chromium.launch({ headless: true })
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(ready.openUrl)
  await page.waitForURL(url => url.pathname === '/setup' || url.pathname.startsWith('/app'))
  if (mode !== '--readback') {
    assert.equal(new URL(page.url()).pathname, '/setup')
    assert.equal(await page.locator('[name=displayName]').inputValue(), name)
    assert.equal(await page.locator('[name=email]').inputValue(), email)
    await page.locator('[name=installationName]').fill(company)
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.waitForURL(url => url.pathname.startsWith('/app/'))
  }

  const response = await page.goto(origin + '/setup')
  assert.equal(response.status(), 200)
  assert.equal(new URL(page.url()).pathname, '/app/monitors')
  if (mode !== '--readback') {
    const created = await context.request.post(origin + '/api/monitors', { headers: { origin }, data: {
      name: monitor, type: 'heartbeat', probes: ['local-a'], intervalMs: 60_000, freshnessMs: 120_000,
      retries: 0, confirmSlots: 1, recoverSlots: 1, heartbeat: { maxAgeMs: 3_600_000, graceMs: 300_000 }, enabled: false,
    } })
    assert.equal(created.status(), 201, 'native monitor creation')
    assert.equal((await created.json()).definition.enabled, false)
  }
  async function read(path) {
    const result = await context.request.get(origin + path, { headers: { origin } })
    assert.equal(result.status(), 200, path)
    return result.json()
  }
  const definitions = await read('/api/definitions/export')
  const matching = definitions.monitors.filter(item => item.name === monitor)
  assert.equal(matching.length, 1)
  assert.equal(matching[0].type, 'heartbeat')
  assert.equal(matching[0].enabled, false)
  assert.equal((await read('/api/installation-name')).installationName, company)
  const { operator } = await read('/auth/session')
  assert.equal(operator.role, 'owner')
  assert.equal(operator.displayName, name)
  assert.equal(operator.email, email)
  console.log(mode === '--readback' ? 'PASS fresh owner sign-in and persistent company and monitor' : 'PASS native first run, owner, company and first monitor')
} catch (error) {
  // Browser errors can include the private dev-entry URL in their navigation trace.
  console.error(String(error.message).replace(/https?:\/\/\S+/g, '[local URL]'))
  process.exitCode = 1
} finally {
  await browser.close()
}
