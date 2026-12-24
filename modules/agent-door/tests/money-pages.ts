import assert from 'node:assert/strict'
import { heldPolicy } from '../conformance/crypto.mjs'
import { amountText } from '../page-words.ts'
import { runtime } from './runtime.mjs'

export async function populateMoneyPages(r: Awaited<ReturnType<typeof runtime>>) {
 const cases = [
  { name: 'receipt', expected: /USD 15\.00.*1500 USD cents.*No funds move/ },
  { name: 'pay', expected: /USD 15\.00.*USD 15\.00.*Northwind Print &amp; Paper/ },
  { name: 'legacy', expected: /1500 in USD \(this app does not say whether that is USD 1,500\.00 or USD 15\.00\), for somebody this company already deals with.*Amount: 1500 in USD .*Imported invoice/ },
  { name: 'contract', expected: /KWD 1\.500/ },
 ]
 // What the app leaves open is said, and one that has a single reading is not split in two.
 const unsaid = 'this app does not say in what unit'
 for (const [value, currency, text] of [[68, 'USD', '68 in USD (this app does not say whether that is USD 68.00 or USD 0.68)'], [68, 'JPY', `68 in JPY (${unsaid})`], [6.8, 'USD', `6.8 in USD (${unsaid})`],
  [68, 'XQZ', `68 in XQZ (${unsaid})`], [68, undefined, '68 (this app does not say in which currency)'], [NaN, undefined, 'Amount unavailable']] as const) assert.equal(amountText(value, currency).replaceAll('\u00a0', ' '), text)
 const review = heldPolicy()
 review.rules = [{ id: 'review', class: '*', do: 'review' }]
 assert.equal((await r.adopt(review)).status, 200)
 const call = async (name: string, mode: string) => {
  const result = await r.tool(name, { idempotency_key: mode + name })
  return result.result._meta['com.runeditrun/' + mode].id
 }
 const reviews = new Map()
 for (const { name } of cases) reviews.set(name, await call(name, 'review'))
 assert.equal((await r.adopt(heldPolicy())).status, 200)
 const items = []
 for (const item of cases) items.push({ ...item, review: reviews.get(item.name), approval: await call(item.name, 'approval') })
 return items
}

export async function checkMoneyPages() {
 const r = await runtime({ money: true })
 try {
  const items = await populateMoneyPages(r)
  const read = async (path: string) => {
   const response = await r.fetch(path, { headers: { cookie: r.c.person.cookie } })
   assert.equal(response.status, 200)
   return (await response.text()).replaceAll('\u00a0', ' ')
  }
  const saved = async () => (await r.db.prepare('SELECT saved FROM agent_door_approvals ORDER BY rowid').all()).results
  const before = await saved()
  const dashboard = await read('/agents')
  for (const { review, approval, expected, name } of items) {
   for (const id of [review, approval]) {
    const row = dashboard.split(`data-${id === review ? 'review' : 'approval'}-id="${id}"`)[1].split(/<\/li><li(?: data-review-id|><a )|<\/section>/)[0]
    assert.match(row, expected)
   }
   const path = '/agents/api/approvals/' + approval
   const detail = await read('/agents/approvals/' + approval)
   assert.match(detail.split('<button')[0], expected)
   const { revision, summary_sha256, classes, summary } = (await r.person(path)).body.approval
   assert.equal(classes[0].facts.measure, 1500)
   if (name === 'pay') assert.equal(summary.amount.value, 15)
   for (const action of ['approve', 'reject']) {
    const form = detail.split(`action="${path}/${action}"`)[1].split('</form>')[0]
    assert.ok(form.includes(`name="revision" value="${revision}"`) && form.includes(`name="summary_sha256" value="${summary_sha256}"`))
   }
  }
  assert.deepEqual(await saved(), before)
 } finally { await r.close() }
}
