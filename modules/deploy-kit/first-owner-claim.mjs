import { isDeepStrictEqual } from 'node:util';
import { refuse } from '../../cli/errors.mjs';
import { normalizeEmail } from '../operator-auth/policy.mjs';
import { query } from './migrations.mjs';
import { matchesPendingUpload, sameDeployment } from './owner.mjs';
import { keepsMailGrant } from './owner-secret-copy.mjs';
import { boundDatabases } from './owner-signin.mjs';
import { deployedFingerprint } from './worker.mjs';
import { hash, stable } from './validation.mjs';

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

export const unverifiedFirstClaim = () => Object.assign(refuse('The first owner claim cannot continue: the serving Worker version is not the upload that proved the owner mailbox, and the change after it could not be attributed to a setup-token renewal by rer alone. No owner was created. Remove this environment and deploy it again to claim the owner.'), {firstClaim:'unverified'});

/** A mail setting cannot stand in for the upload that proved the owner mailbox. */
export const unfinishedFirstClaim = () => Object.assign(refuse('The first owner claim is not finished, and this deploy changes the mail settings it was uploaded with. A mail setting is no evidence of who owns this environment\'s data. Nothing was uploaded and no owner was created. Deploy again with the first deploy\'s mail settings to finish the claim, or remove this environment and deploy it again.'), {firstClaim:'unfinished'});

/** The first-owner proof this record still holds: only a recorded bootstrap outcome ends it.
 * An upload that replaces the record carries it as `heldFirstClaim`, where it was proven. */
export const heldFirstClaim = state => state.ownerClaim ? undefined
 : state.pendingUpload?.firstClaim ?? state.pendingUpload?.heldFirstClaim ?? state.receipt?.firstClaim;

/** The first upload's own answer was lost before it named a version: nothing read later can prove which one it made. */
export const unidentifiedFirst = state => Boolean(state.pendingUpload?.firstClaim && !state.pendingUpload.firstClaim.uploadVersionId);

/** The proof was left on an earlier version than the one the record now holds. */
export const strandedFirstClaim = state => Boolean(!state.ownerClaim && !state.pendingUpload && state.receipt?.firstClaim
 && !sameDeployment(state.receipt.firstClaim.provider, state.receipt.provider));

// A renewed setup token keeps the first-claim proof only on the version this
// controller's own answered single-secret PUT made from the proven one. Order, etag,
// fingerprint and secret names alone fit a change to any other secret, so the caller
// vouches for the PUT and this compares the starting version with its successor: every
// binding reads as it did, and the grant and bootstrap mailbox are still as uploaded.
export async function renewedFirstClaim(api, worker, state, live) {
 const proof = state.receipt.firstClaim, start = state.receipt.provider;
 if (!proof?.uploadVersionId || state.ownerClaim || !sameDeployment(proof.provider,start) || proof.fingerprint !== state.receipt.fingerprint) return false;
 let before;
 try { before = await api.request(`/workers/scripts/${worker}/versions/${start.versionId}`); }
 catch (error) { if (error.status === 404) return false; throw error; }
 const first = before?.resources?.bindings, version = live.version.resources?.bindings, settings = live.settings.bindings;
 if (before?.id !== start.versionId || before.resources?.script?.etag !== start.etag || live.etag !== start.etag) return false;
 if (![first,version,settings].every(rows => Array.isArray(rows) && rows.every(row => typeof row?.name === 'string'))) return false;
 if (![undefined,'secret'].includes(live.version.annotations?.['workers/triggered_by'])) return false;
 // A secret reads back as its name and type, so a renewal leaves the whole list as it was.
 const listed = rows => stable([...rows].sort((a,b) => a.name.localeCompare(b.name)));
 if (listed(version) !== listed(first) || !keepsMailGrant(live.version,state.receipt)) return false;
 const grant = rows => rows.filter(row => row.type === 'send_email'), mailbox = rows => rows.filter(row => row.name === proof.emailField);
 for (const rows of [version,settings]) {
  if (deployedFingerprint({bindings:rows}) !== proof.fingerprint || !rows.some(row => row.name === proof.tokenField && row.type === 'secret_text')) return false;
  if (![grant,mailbox,databases].every(select => isDeepStrictEqual(select(rows),select(first)))) return false;
 }
 const [row] = mailbox(first), allowed = grant(first)[0]?.allowed_destination_addresses;
 if (mailbox(first).length !== 1 || grant(first).length !== 1 || !isDeepStrictEqual(databases(first),proof.databases)) return false;
 if (!Array.isArray(allowed) || !allowed.some(email => hash(email) === proof.emailHash)) return false;
 return row.type === 'secret_text' || row.type === 'plain_text' && typeof row.text === 'string' && hash(row.text.trim().toLowerCase()) === proof.emailHash;
}
