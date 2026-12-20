import { defineTool } from '../index.ts'
import { withMoneyDisplay } from '../page-words.ts'

// Local records only. The classifier counts minor units, but the payment
// summary is already in dollars. The historical tool has no unit contract.
export function moneyTools() {
  return [
    { name: 'receipt', title: 'Record payment evidence', summary: { payee: 'Northwind Print', items: ['1500 USD cents', 'No funds move'] } },
    { name: 'pay', title: 'Pay supplier', summary: { amount: { value: 15, currency: 'USD' }, payee: 'Northwind Print & Paper' } },
    { name: 'legacy', title: 'Check historical entry', summary: { amount: { value: 1500, currency: 'USD' }, items: ['Imported invoice 1036'] } },
    { name: 'contract', title: 'Accept quote', summary: { items: ['Printing agreement'] } },
  ].map(({ name, title, summary }) => {
    const cls = name === 'contract' ? 'commitment' : 'money'
    const tool = defineTool({
      name: 'synthetic.' + name, title, description: title, classes: [cls], clauses: ['BASE-AGENT-002'],
      scope: 'records:write', readOnly: false, inputSchema: { type: 'object', properties: {} }, outputSchema: { type: 'object' },
      classify: () => [{ class: cls, facts: { measure: 1500, currency: cls === 'money' ? 'USD' : 'KWD', counterparty: 'known' } }],
      summary: () => summary,
      async run(_, ctx) {
        await ctx.db.prepare('INSERT INTO test_records(id,value) VALUES(?,?)').bind(ctx.operationId, name).run()
        return { result: {} }
      },
    })
    return name === 'legacy' ? tool : withMoneyDisplay(tool, {
      money: { USD: 'minor' }, commitment: { KWD: 'minor' }, summary: { USD: 'major' },
    })
  })
}
