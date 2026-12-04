import { isDeepStrictEqual } from 'node:util';
import { normalizeEmail } from '../operator-auth/policy.mjs';
import { query } from './migrations.mjs';
import { matchesPendingUpload, sameDeployment } from './owner.mjs';
import { boundDatabases } from './owner-signin.mjs';
import { deployedFingerprint } from './worker.mjs';
import { hash } from './validation.mjs';

const databases = bindings => bindings.filter(row => row.type === 'd1').map(({name,id}) => ({name,id})).sort((a,b) => a.name.localeCompare(b.name));

// Take evidence from the first PUT itself. Its fingerprint omits secret values,
// so commit separately to the bootstrap mailbox that was actually uploaded.
export function firstClaimIntent(metadata, fingerprint, emailField, tokenField) {
 const bindings = metadata.bindings;
 const allowed = bindings.find(row => row.type === 'send_email')?.allowed_destination_addresses;
 const email = bindings.find(row => row.name === emailField);
 const token = bindings.find(row => row.name === tokenField);
 if (!allowed || !email?.text || token?.type !== 'secret_text' || !token.text) return;
 const mailbox = allowed.find(address => address === email.text.trim().toLowerCase());
 const d1 = databases(bindings);
 if (!mailbox || !d1.length) return;
 return {fingerprint, emailField, tokenField, emailHash:hash(mailbox), databases:d1};
}

// A missing owner row alone never authorizes bootstrap. The exact first
// version must still serve with the original bindings and pristine auth D1.
export async function firstClaimMailbox(api, state, live, planned, field, supplied) {
 const pending = state.pendingUpload;
 const proof = pending ? pending.firstClaim : state.receipt?.firstClaim;
 if (!proof?.uploadVersionId || state.ownerClaim || state.pendingSecret || !live || proof.emailField !== field) return;
 if (pending) {
  if (state.receipt || pending.previous || !matchesPendingUpload(pending,live) || proof.fingerprint !== pending.fingerprint) return;
 } else if (!sameDeployment(proof.provider,live) || proof.fingerprint !== state.receipt.fingerprint) return;
 const settings = live.settings.bindings, version = live.version.resources?.bindings;
 if (!Array.isArray(version) || deployedFingerprint(live.settings) !== proof.fingerprint ||
     deployedFingerprint({bindings:version}) !== proof.fingerprint) return;
 const grant = settings.find(row => row.type === 'send_email');
 if (!isDeepStrictEqual(grant,version.find(row => row.type === 'send_email'))) return;
 const mailbox = grant?.allowed_destination_addresses?.find(email => hash(email) === proof.emailHash);
 if (!mailbox || supplied !== undefined && normalizeEmail(supplied) !== mailbox) return;
 const row = settings.find(row => row.name === field);
 if (!row || !isDeepStrictEqual(row,version.find(item => item.name === field)) ||
     !(row.type === 'secret_text' || row.type === 'plain_text' && normalizeEmail(row.text) === mailbox)) return;
 if (![settings,version].every(rows => rows.some(item => item.name === proof.tokenField && item.type === 'secret_text') &&
     isDeepStrictEqual(databases(rows),proof.databases))) return;
 const retained = boundDatabases(state,live,planned);
 if (!isDeepStrictEqual(databases(retained),proof.databases)) return;
 let authStores = 0;
 for (const {id} of retained) {
  const [tables] = await query(api,id,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('oa_bootstrap','oa_operators')");
  if (!tables.results.length) continue;
  if (tables.results.length !== 2 || ++authStores > 1) return;
  const [used] = await query(api,id,'SELECT 1 FROM oa_bootstrap UNION ALL SELECT 1 FROM oa_operators LIMIT 1');
  if (used.results.length) return;
 }
 if (authStores === 1) return mailbox;
}
