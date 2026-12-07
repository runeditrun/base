import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// Uptime's .190 and HappyToHelp's .199 (also through .210) use these same
// migration, import and diagnostic implementations. The rest of the kit, including
// its caller's provider transport and deploy policy, stays with the pin.
const sources = {
 'modules/deploy-kit/d1-import.mjs': '4eeef85c3b156d3c1faba6b9c81ae374d381f85a122cdeb01bfda167790fe357',
 'modules/deploy-kit/migrations.mjs': 'bdf76d980a01a430bd0ce9ba53bddc3d097a68861c6d0e995ca69fa769445ecd',
 'modules/deploy-kit/diagnostics.mjs': 'ae207d63d6a17e608c13915d5fd0d471da02ff49728780a471f1ba8ff5b6c76b',
};
export const patchedDeployKitFiles = Object.keys(sources);

export function compatibleDeployKit(directory) {
 try {
  return Object.entries(sources).every(([path, digest]) => {
   const file = join(directory, path), stat = lstatSync(file);
   return stat.isFile() && stat.size <= 64 * 1024 && realpathSync(file) === file &&
    createHash('sha256').update(readFileSync(file)).digest('hex') === digest;
  });
 } catch { return false; }
}
