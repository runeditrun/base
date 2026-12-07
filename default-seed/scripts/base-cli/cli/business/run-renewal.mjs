import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { renewalExitCode, renewalReserveMs, renewalVariables, resumeRecord, stopRecord } from '../renewal-contract.mjs';

const count = value => Number.isSafeInteger(value) && value >= 0;
const iso = value => new Date(value).toISOString();
function wellFormed(record) {
 const target = record?.target;
 return record?.version === 1 && ['migrations', 'publish'].includes(record.stage) && count(record.applied) && count(record.confirmed) && count(record.total)
  && record.confirmed <= record.total && typeof record.expiresAt === 'string' && /^[a-f0-9]{32}$/.test(target?.accountId ?? '')
  && typeof target.worker === 'string' && /^[a-f0-9]{40}$/.test(target.sha ?? '') && /^[a-f0-9]{40}$/.test(target.tree ?? '') && Object.keys(target).length === 4;
}

/** One `rer business run` continuing a plain `rer deploy` past its Cloudflare lease (cli/deploy-renewal.mjs has the
 * deploy's half). Only a command rer resolves as its own `deploy` verb is offered the folder; anything else keeps one
 * lease and is never run again. `next` says whether the attempt that just ended may continue, after the caller confirmed
 * its lease's cleanup; `matches` checks the fresh lease against the paused deploy before anything runs under it. */
export function deployRenewal() {
 let folder, offered = false, previous;
 return {
  async prepare(args, env, lease) {
   offered = args?.[0] === 'deploy';
   if (!offered) return;
   folder ??= await mkdtemp(join(tmpdir(), 'rer-renewal-'));
   await rm(join(folder, stopRecord), { force: true });
   Object.assign(env, { [renewalVariables.folder]: folder, [renewalVariables.expiry]: lease.credential_expires_at });
  },
  matches: lease => !previous || lease.account_id === previous.target.accountId,
  async next({ code, credentialExpired, lease, cleanup, aborted, now = Date.now() }) {
   if (!offered || code !== renewalExitCode || credentialExpired) return;
   const record = await readFile(join(folder, stopRecord), 'utf8').then(JSON.parse).catch(() => undefined);
   const declined = reason => ({ declined: reason });
   if (aborted) return declined('it was stopped');
   if (!wellFormed(record)) return declined('its pause record is missing or malformed');
   if (!['revoked', 'expired'].includes(cleanup)) return declined('the cleanup of its credential is unconfirmed');
   if (record.target.accountId !== lease.account_id || record.expiresAt !== iso(lease.credential_expires_at)) return declined('its pause record names another account or credential');
   if (Date.parse(lease.credential_expires_at) - now > renewalReserveMs) return declined('its credential was not about to expire');
   if (record.applied < 1 || previous && (record.confirmed <= previous.confirmed || record.total !== previous.total || !isDeepStrictEqual(record.target, previous.target)))
    return declined('it confirmed no new progress');
   previous = record;
   await writeFile(join(folder, `${resumeRecord}.partial`), JSON.stringify(record), { mode: 0o600 });
   await rename(join(folder, `${resumeRecord}.partial`), join(folder, resumeRecord));
   return { record };
  },
  close: () => folder && rm(folder, { recursive: true, force: true }),
 };
}
