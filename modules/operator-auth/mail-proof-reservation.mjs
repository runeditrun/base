export async function reserveProof(store, mode, key, window, email) {
  // The walk relay checks the destination against the verified Business owner.
  if (mode === 'recorder') return store.first('INSERT OR IGNORE INTO oa_limits(key,window,count) VALUES(?,?,1) RETURNING key', [key, window]);
  const authority = await store.first("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('oa_owner_mailboxes','oa_local_mail_authority')");
  if (authority.n !== 2) return false;
  // Cloudflare additionally requires the exact locally verified IdP claim.
  // Its portable JTI ledger alone cannot establish present mailbox authority.
  if (mode === 'cloudflare') {
    const history = await store.first("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('oc_owner_claims','oc_idp_grants')");
    if (history.n !== 2) return false;
  }
  return store.first(`INSERT OR IGNORE INTO oa_limits(key,window,count)
    SELECT ?,?,1 FROM oa_local_mail_authority a
    JOIN oa_owner_mailboxes m ON m.operator_id=a.operator_id AND m.operator_version=a.operator_version
    JOIN oa_mail_proof_owner o ON o.id=m.operator_id AND o.version=m.operator_version AND o.email=m.email
    ${mode === 'cloudflare' ? `JOIN oc_owner_claims c ON c.jti=a.claim_jti AND c.operator_id=o.id AND c.email=o.email AND c.completed=1
    JOIN oc_idp_grants g ON g.jti=c.jti AND g.sector_id=c.installation_id` : ''}
    WHERE o.email=? RETURNING key`, [key, window, email]);
}
