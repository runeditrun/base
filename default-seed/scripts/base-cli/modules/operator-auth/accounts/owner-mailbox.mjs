import { trustedEmail } from '../identity/principal.mjs';
import { demoEffectsEnabled } from '../../demo/effects.mjs';

export function verifiedPrincipalMailbox(config, person, principal, clock) {
  if (!config.local && !demoEffectsEnabled() && person.owner && person.email === config.OWNER_EMAIL &&
      !principal.amr?.includes('dev') && trustedEmail(principal, clock()) === person.email) return person.email;
}

export function verifiedLinkMailbox(config, link, owner) {
  if (owner && !config.local && !demoEffectsEnabled() && link.kind === 'magic' && !link.dev &&
      link.email === config.OWNER_EMAIL) return link.email;
}

// Used inside the transaction that issues the session from a verified address.
// The bootstrap record, active role, operator revision and mailbox must all
// agree at the write, even if the account changed during provider verification.
export async function recordOwnerMailbox(store, sessionId, email) {
  if (!email || !await store.first("SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_owner_mailboxes'")) return [];
  return [[`INSERT INTO oa_owner_mailboxes(operator_id,operator_version,email)
    SELECT o.id,o.version,o.email FROM oa_sessions s
    JOIN oa_mail_proof_owner o ON o.id=s.operator_id AND o.version=s.operator_version
    WHERE s.id=? AND o.email=?
    ON CONFLICT(operator_id) DO UPDATE SET operator_version=excluded.operator_version,email=excluded.email`, [sessionId, email]]];
}

// Append this statement to the native transaction which consumes the verified
// email proof. The live owner projection fences concurrent authority changes.
export function verifiedOwnerMailboxStatements(db, { id, version }, verifiedOwnerEmail) {
  if (!verifiedOwnerEmail) return [];
  return [db.prepare(`INSERT INTO oa_owner_mailboxes(operator_id,operator_version,email)
    SELECT id,version,email FROM oa_mail_proof_owner WHERE id=? AND version=? AND email=?
    ON CONFLICT(operator_id) DO UPDATE SET operator_version=excluded.operator_version,email=excluded.email`)
    .bind(id, version, verifiedOwnerEmail)];
}
