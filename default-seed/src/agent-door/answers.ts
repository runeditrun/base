import type { AnswerEntry } from '../../../modules/agent-door/index.ts'

/** Base's own refusal codes, added to the door's table: what happened, and what the agent can do next. */
export const baseAnswers: Record<string, AnswerEntry> = {
  operator_role_required: { message: 'The person this agent acts for is not an active owner or admin, and people records need one.',
    next: 'Carry on with other work; an owner or admin does this step, or makes your sponsor an admin, under Operator access on /app.' },
  person_not_found: { message: 'No person has that id.', next: 'Call base.people.list for current ids, then resend with one of them.' },
  operator_not_found: { message: 'No teammate has that id.', next: 'Use the id base.access.invite returned or an operator event named (base.events.list), then resend with it.' },
  delegated_owner_change: { message: 'Agents cannot change an owner\'s access or the access of the person they act for.',
    next: 'Leave owners and your own sponsor out of the change; an owner makes that change under Operator access on /app.' },
  role_unchanged: { message: 'That teammate already has this role. Nothing changed.', next: 'Nothing to do; read base://operator/<id> to confirm their role.' },
  missing_binding: { message: 'This installation has no FILES storage binding, so erasure cannot remove stored files. Nothing was erased.',
    next: 'Adding the FILES binding is a deploy step: report it to the person who runs this installation and carry on with other work.' },
  undo_evidence_changed: { message: 'The saved note changed or was removed after the review, so it cannot be undone from here.',
    next: 'Nothing was undone; read the person with base.people.read to see the notes as they are now.' },
  invalid_delegation: { message: 'The agent and the person it acts for were not named for this access change.',
    next: 'Resend through the door with the agent\'s own credential; the door supplies both.' },
  invitation_conflict: { message: 'An invitation or teammate with that email already exists with a different role or state.',
    next: 'Do not invite that email again; a person sees and changes its current invitation under Operator access on /app.' },
  invitation_required: { message: 'That teammate has not accepted their invitation yet, so their role cannot change.',
    next: 'Resend the role change after they accept the invitation; carry on with other work meanwhile.' },
  email_not_allowed: { message: 'That email is outside this installation\'s sign-in allow list.',
    next: 'Invite an email on the allow list; changing the allow list is a deploy setting for the person who runs this installation.' },
  authority_changed: { message: 'Someone changed this teammate\'s access while the call ran. Nothing changed.',
    next: 'Resend the same change with a new idempotency_key if it is still needed; it is decided against the teammate\'s current access.' },
  last_owner: { message: 'That change would leave this installation without an owner. Nothing changed.',
    next: 'Leave the last owner in place; an owner adds another owner first under Operator access on /app.' },
}
