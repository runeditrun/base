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

// rer 0.2.211 through 0.2.223 shipped this grouping, and the migration, ledger and import modules it runs beside,
// unchanged. A first install whose files included one call of changes() or last_insert_rowid() imported every file
// alone, about 5 s each. This launcher's grouping replaces it; those pins' other modules stay their own.
const grouping = { 'modules/deploy-kit/migration-batches.mjs': 'b7fac81daf547de47218fed0a97e086ef1c5e8ffa4d5c84ca611617593a81a03' };
export const groupingFiles = Object.keys(grouping);

// rer 0.2.199 through 0.2.217 shipped modules/deploy-kit/installer-authority.mjs and installer-key.mjs unchanged.
// They name the installer key by the deploying executor, so the same Business is refused its own update after a
// re-Connect. This launcher's installer-key.mjs (bound to the Business, adopting those records) replaces the pinned
// one and brings its own authority module. The digest is sha256 over the two files' bytes, authority first.
const executorBound = ['modules/deploy-kit/installer-authority.mjs', 'modules/deploy-kit/installer-key.mjs'];
const executorBoundDigest = 'eba74b8e609ab0365b9a1903ede4109624f75cc48e455879640120f20320b925';
export const installerKeyFiles = ['modules/deploy-kit/installer-key.mjs'];

// rer 0.2.194 through 0.2.221 shipped these two files unchanged. Their deploy dropped the settings a Business's
// mail.mailbox hands a HappyToHelp tool (so its mailbox never bound) and named no setting it left out. This launcher's
// mail inputs replace the pin's, and its setting kinds take the pin's own declaration loading (pinned-deploy-settings.mjs).
const mailSettings = {
 'modules/deploy-kit/mail-inputs.mjs': '9acf2616d3ab61ff1eb2da13e94fe7fb716c475f8e57b03b258fecb040f41da6',
 'cli/deploy-settings.mjs': 'aa23c2a20f84e4c5310f94a06f0fc72010f6216c295e0643db40e7b898cbc617',
};
export const mailSettingsFiles = Object.keys(mailSettings);

// A native hook imports its own version controller, including in a child
// process. Match the released implementations through 0.2.237.
export const nativeVersionFiles = ['modules/deploy-kit/native-version.mjs'];
export function nativeVersionKit(directory) {
 try {
  const digest = createHash('sha256').update(regular(directory, nativeVersionFiles[0])).digest('hex');
  return [
   'a6c3f60e9cc6a04fb0bb9e464dd98c3d30b53ed2bbcf76088af74d0d5e304ab8',
   'a46a21cb624b5037a92f12c16b20d443c158470336b3bb69338cd48f044c8800',
   '7a68bd179139c503fbd14d1fc715d5f5abc5032c974888c4e30cef2a71622cfb',
   'a6aef2ad8ead8445816ad3db89c946bbdc8cb5c1198bcd16a0f70938585e860b',
  ].includes(digest);
 } catch { return false; }
}

const regular = (directory, path) => {
 const file = join(directory, path), stat = lstatSync(file);
 return stat.isFile() && stat.size <= 64 * 1024 && realpathSync(file) === file ? readFileSync(file) : undefined;
};
export function compatibleDeployKit(directory) {
 try { return Object.entries(sources).every(([path, digest]) => createHash('sha256').update(regular(directory, path)).digest('hex') === digest); }
 catch { return false; }
}
export function groupingKit(directory) {
 try { return Object.entries(grouping).every(([path, digest]) => createHash('sha256').update(regular(directory, path)).digest('hex') === digest); }
 catch { return false; }
}
export function mailSettingsKit(directory) {
 try { return Object.entries(mailSettings).every(([path, digest]) => createHash('sha256').update(regular(directory, path)).digest('hex') === digest); }
 catch { return false; }
}
export function executorBoundInstallerKit(directory) {
 try {
  const hash = createHash('sha256');
  for (const path of executorBound) hash.update(regular(directory, path));
  return hash.digest('hex') === executorBoundDigest;
 } catch { return false; }
}
