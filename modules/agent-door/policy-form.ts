import { classIds, type ClassId } from './policy/catalogue.ts'
import { canonical, durationSeconds, scopeFields, type Disposition, type PolicyDocument, type Rule } from './policy/document.ts'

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
  return rule?.class === '*' && cls === SENDS && rule.do === 'autonomous' ? 'unnamed' : rule?.do
}

const plain = (cls: ClassId, answer: Disposition): Rule => ({ id: cls, class: cls, do: answer, ...(answer === 'approval' ? formPolicy.asksFirst : {}) })

/** What the form adds to an owner's own document when customer sends go back to unnamed: a rule for the rest that allows, and
 * by name what the rest had said until now. The page script leaves out every kind the document names itself. */
export function restRules({ rules }: PolicyDocument, classes: readonly ClassId[]): Rule[] {
  const rest = rules.find(rule => rule.class === '*')
  return !rest ? unnamedRules(classes) : rest.do === 'autonomous' ? [rest]
    : [...classIds.filter(cls => cls !== SENDS).map(cls => ({ ...rest, id: cls, class: cls })), unnamedAllowed]
}

/** What the form adds when customer sends stay unnamed. The last rule would also allow a kind of action this app gains
 * later, which the owner was never asked about, so each kind the app does not have yet asks first. */
export const unnamedRules = (classes: readonly ClassId[]): Rule[] =>
  [...classIds.filter(cls => cls !== SENDS && !classes.includes(cls)).map(cls => plain(cls, 'approval')), unnamedAllowed]

const refWords: Record<string, string> = { sponsor: 'the person the agent works for', 'role:owner': 'an owner', 'role:editor': 'an editor' }
/** Who says yes and until when, where an owner's own rule differs there from what the form writes. */
export function askTerms(rule: Rule | undefined): string {
  if (rule?.do !== 'approval' || canonical({ approver: rule.approver, wait: rule.wait }) === canonical(formPolicy.asksFirst)) return ''
  const hours = Math.floor(durationSeconds(rule.wait)! / 3600), one = hours % 24 ? [hours, 'hour'] : [hours / 24, 'day']
  return `${[...new Set(rule.approver!.map(ref => refWords[ref] ?? 'a named person'))].join(' or ').replace(/^./, first => first.toUpperCase())} says yes within ${one[0]} ${one[1]}${one[0] === 1 ? '' : 's'}. Another answer here drops that.`
}

/** Whether the form can show this policy: one plain rule for a kind of action, and at most one for the rest. A limit, a rule for one
 * agent or customer, or two rules for one kind say more than one answer can. */
export function formShows({ rules, spend }: PolicyDocument): boolean {
  return !(spend && 'caps' in spend) && new Set(rules.map(rule => rule.class)).size === rules.length && rules.every(rule => scopeFields.every(field => rule[field] === undefined))
}

/** Whether the form would write this policy itself. Of any other, a save changes only the answers the owner changed. */
export function formWrites({ rules, reviewers, spend }: PolicyDocument, classes: readonly ClassId[]): boolean {
  const named = rules.filter(rule => classes.some(cls => cls === rule.class)), others = rules.filter(rule => !named.includes(rule))
  const whole = !others.length || classes.every(cls => named.some(rule => rule.class === cls) !== (cls === SENDS))
    && classes.includes(SENDS) && canonical(others.map(rule => canonical(rule)).sort()) === canonical(unnamedRules(classes).map(rule => canonical(rule)).sort())
  return whole && canonical({ reviewers, spend }) === canonical(formPolicy.rest) && named.every(rule => canonical(rule) === canonical(plain(rule.class as ClassId, rule.do)))
}
