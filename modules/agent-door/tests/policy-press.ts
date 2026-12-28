const plain = (text: string) => text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
/** The answers the policy form shows, by kind of action. */
export const shownAnswers = (html: string): Record<string, string> =>
  Object.fromEntries([...html.matchAll(/data-policy-class="(\w+)"[\s\S]*?<\/select>/g)].map(([select, cls]) => [cls, /value="(\w+)" selected/.exec(select)?.[1]]))
/** What Save policy sends: the page's own script, given the choices of the page as the owner left them. */
export function press(html: string, chosen: Record<string, string>) {
  const script = html.slice(html.indexOf('function changedPolicy'), html.indexOf("document.addEventListener('change'"))
  const selects = [...html.matchAll(/data-policy-class="(\w+)" data-policy-was="(\w*)"/g)].map(([, policyClass, policyWas]) => ({ dataset: { policyClass, policyWas }, value: chosen[policyClass!] ?? policyWas }))
  const attribute = (name: string) => plain(new RegExp(`data-policy-${name}="([^"]*)"`).exec(html)![1]!)
  const ruleOf = ({ dataset: { policyClass: cls }, value }: (typeof selects)[number]) => ({ id: cls, class: cls, do: value, ...value === 'approval' ? { approver: ['role:owner'], wait: 'P30D' } : {} })
  return new Function('form', 'selects', 'ruleOf', script + 'return changedPolicy(form, selects, ruleOf)')({ dataset: { policyDocument: attribute('document'), policyUnnamed: attribute('unnamed') } }, selects, ruleOf)
}
