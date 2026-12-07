import { isDeepStrictEqual } from 'node:util';
import { resourceName } from '../../modules/deploy-kit/validation.mjs';
import { renewalReserveMs } from '../renewal-contract.mjs';

const count = value => Number.isSafeInteger(value) && value >= 0;
const digest = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
function wellFormed(record) {
 const target = record?.target;
 return record?.version === 1 && typeof record.expiresAt === 'string' && ['migrations', 'publish'].includes(record.stage)
  && count(record.applied) && count(record.confirmed) && count(record.total) && record.confirmed <= record.total
  && (record.stage === 'publish' ? record.confirmed === record.total : record.confirmed < record.total)
  && typeof target?.accountId === 'string' && /^[a-f0-9]{32}$/.test(target.accountId)
  && resourceName(target.worker) && digest(target.sha) && digest(target.tree) && Object.keys(target).length === 4;
}

/** Validate the paused deploy against the current lease and the previous confirmed checkpoint. */
export function renewalRefusal(record, lease, previous, now = Date.now()) {
 if (!wellFormed(record)) return 'its pause record is missing or malformed';
 const deadline = Date.parse(lease.credential_expires_at);
 if (record.target.accountId !== lease.account_id || record.expiresAt !== new Date(deadline).toISOString())
  return 'its pause record names another account or credential';
 if (deadline <= now) return 'its credential expired';
 if (deadline - now > renewalReserveMs) return 'its credential was not about to expire';
 if (previous && (record.total !== previous.total || !isDeepStrictEqual(record.target, previous.target)))
  return 'its paused deployment target or migration total changed';
 // The ledger can already hold migrations in databases the deploy had yet to check at the previous pause.
 const confirmedSincePause = record.confirmed - (previous?.confirmed ?? 0);
 if (record.applied < 1 || record.applied > confirmedSincePause) return 'it confirmed no new progress';
}
