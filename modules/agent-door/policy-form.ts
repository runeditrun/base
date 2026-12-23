import type { ClassId } from './policy/catalogue.ts'
import { canonical, type PolicyDocument, type Rule } from './policy/document.ts'

/** What the owner's form writes besides the answers. The page script takes it from here, so the form can tell its own policy. */
export const formPolicy = {
  asksFirst: { approver: ['role:owner'], wait: 'P30D' } satisfies Pick<Rule, 'approver' | 'wait'>,
  rest: { reviewers: ['role:owner'], spend: { none: true } } satisfies Pick<PolicyDocument, 'reviewers' | 'spend'>,
}

/** Whether the form can show this policy whole: one plain answer for each kind of action, and nothing it would drop on the next save. */
export function formShows({ rules, reviewers, spend }: PolicyDocument, classes: readonly ClassId[]): boolean {
  return canonical({ reviewers, spend }) === canonical(formPolicy.rest) && rules.every(rule => rule.class !== '*' && classes.includes(rule.class) &&
    canonical(rule) === canonical({ id: rule.class, class: rule.class, do: rule.do, ...(rule.do === 'approval' ? formPolicy.asksFirst : {}) }))
}
