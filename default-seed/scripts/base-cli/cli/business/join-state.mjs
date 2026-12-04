import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { originUrl } from './api.mjs';
import { stateDirectory } from './state.mjs';

export const businessUuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
export const joinServiceId = (origin, businessId) => createHash('sha256').update(JSON.stringify([origin, businessId])).digest('hex').slice(0, 24);
export const joinFolderName = (origin, businessId, id) => origin === originUrl() ? businessId : businessId + '-' + id;

export function recoverJoinIdentity(pending, address) {
 if (!pending || pending.origin) return pending;
 // The first join build saved only the code hash. Its folder still binds the
 // credential to the Business and default origin or the explicit test origin.
 const folder = dirname(dirname(stateDirectory()));
 const businessId = new RegExp(`^(${businessUuid})(?:-[a-f0-9]{24})?$`).exec(basename(folder))?.[1];
 const origin = originUrl(address);
 const joinService = joinServiceId(origin, businessId);
 const expected = businessId && join(homedir(), 'Run Edit Run', joinFolderName(origin, businessId, joinService), '.rer-home', 'business');
 if (expected !== stateDirectory()) {
  throw Error('This earlier join is still pending. Run rer business disconnect from its company folder. For an earlier join with --origin, pass the same --origin to disconnect.');
 }
 return { ...pending, origin, businessId, credentialVersion: 2, joinService };
}
