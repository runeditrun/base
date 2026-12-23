import { classIds, type ClassId } from './policy/catalogue.ts'
import { canonical, type Disposition, type PolicyDocument, type Rule } from './policy/document.ts'

/** What the owner's form writes besides the answers. The page script takes it from here, so the form can tell its own policy. */
export const formPolicy = {
  asksFirst: { approver: ['role:owner'], wait: 'P30D' } satisfies Pick<Rule, 'approver' | 'wait'>,
  rest: { reviewers: ['role:owner'], spend: { none: true } } satisfies Pick<PolicyDocument, 'reviewers' | 'spend'>,
}

/** The rule for whatever no other rule names, in force until the owner saves a policy. It names no customer sends, so the
 * door still holds the first of each kind (standing.ts). A rule that names them and lets them go ends that hold. */
export const unnamedAllowed: Rule = { id: 'approved-tools', class: '*', do: 'autonomous' }
const SENDS = 'external'

/** An answer in the form. `unnamed` is for customer sends only: allowed, and named by no rule. */
export type FormAnswer = Disposition | 'unnamed'

/** The answer in force for one kind of action, or undefined where the policy has none. */
export function formAnswer({ rules }: PolicyDocument, cls: ClassId): FormAnswer | undefined {
  const rule = rules.find(rule => rule.class === cls) ?? rules.find(rule => rule.class === '*')
  return rule?.class === '*' && cls === SENDS ? 'unnamed' : rule?.do
}

const plain = (cls: ClassId, answer: Disposition): Rule => ({ id: cls, class: cls, do: answer, ...(answer === 'approval' ? formPolicy.asksFirst : {}) })

/** What the form adds when customer sends stay unnamed. The last rule would also allow a kind of action this app gains
 * later, which the owner was never asked about, so each kind the app does not have yet asks first. */
export const unnamedRules = (classes: readonly ClassId[]): Rule[] =>
  [...classIds.filter(cls => cls !== SENDS && !classes.includes(cls)).map(cls => plain(cls, 'approval')), unnamedAllowed]

/** Whether the form can show this policy whole: one plain answer for each kind of action, and nothing it would drop or add on the next save. */
export function formShows({ rules, reviewers, spend }: PolicyDocument, classes: readonly ClassId[]): boolean {
  const named = rules.filter(rule => classes.some(cls => cls === rule.class)), others = rules.filter(rule => !named.includes(rule))
  const whole = !others.length || classes.every(cls => named.some(rule => rule.class === cls) !== (cls === SENDS))
    && classes.includes(SENDS) && canonical(others.map(rule => canonical(rule)).sort()) === canonical(unnamedRules(classes).map(rule => canonical(rule)).sort())
  return whole && canonical({ reviewers, spend }) === canonical(formPolicy.rest) && named.every(rule => canonical(rule) === canonical(plain(rule.class as ClassId, rule.do)))
}
