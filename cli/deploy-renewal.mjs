import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { refuse, RerError } from './errors.mjs';
import { renewalExitCode, renewalReserveMs, renewalVariables, resumeRecord, stopRecord } from './renewal-contract.mjs';

// See renewal-contract.mjs for the whole exchange with rer business run.
const readRecord = path => readFile(path, 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return undefined; throw error; });

/** Always removes the variables, so no build step, hook or later child sees the folder. Returns the deploy's renewal
 * (handed to the deploy kit) only when `eligible()` holds: a plain deploy by rer's own controller, without a custom hook. */
export async function armRenewal(env, { eligible, now = Date.now } = {}) {
 const folder = env[renewalVariables.folder], deadline = Date.parse(env[renewalVariables.expiry] ?? '');
 delete env[renewalVariables.folder]; delete env[renewalVariables.expiry];
 if (typeof folder !== 'string' || !folder || !Number.isFinite(deadline) || !await eligible()) return;
 const resumed = await readRecord(join(folder, resumeRecord));
 let committed = 0, target;
 return {
  // The kit names what it deploys before it provisions, migrates or uploads: a resumed run must be the same one.
  continuity(identity) {
   target = identity;
   if (resumed && !isDeepStrictEqual(resumed.target, identity))
    throw refuse('This deploy continues an earlier one under a fresh credential, but its Cloudflare account, Worker or commit changed. Nothing was changed. Run the deploy again yourself to start it afresh.');
  },
  applied() { committed++; },
  // Never without progress this run: a stop must always leave the next attempt less to do.
  due: () => committed > 0 && deadline - now() < renewalReserveMs,
  async stopped({ stage, confirmed, total }) {
   const record = { version: 1, stage, applied: committed, confirmed, total, target, expiresAt: new Date(deadline).toISOString() };
   await writeFile(join(folder, `${stopRecord}.partial`), JSON.stringify(record), { mode: 0o600 });
   await rename(join(folder, `${stopRecord}.partial`), join(folder, stopRecord));
   return new RerError('credential_renewal', `Deploy paused at a safe point before its Cloud credential expires: ${confirmed} of ${total} D1 migrations are applied and confirmed, ${committed} by this run. Nothing was published yet. rer business run continues it under a fresh credential.`, renewalExitCode);
  },
 };
}
