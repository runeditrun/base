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

// rer 0.2.194 through 0.2.288 shipped provider-transport.mjs in two forms. Both gave up on a Cloudflare read after two
// tries of 15 s. This launcher's (same call, a third try for reads only) also serves an app whose own deploy command
// runs its pin's kit for the last inspection.
export const providerReadFiles = ['modules/deploy-kit/provider-transport.mjs'];
const providerReads = new Set([
 'd257321f5376ff454a8ad5a80afe642a99112e45a7e230968c9062ad9ae2afcc', // 0.2.194 through 0.2.282
 'bf3a302ecb7bac87cddae71b4d61c24ae880505ce0e26ea94277ccf4688a7d6b', // through 0.2.288
]);
export function providerReadKit(directory) {
 try { return providerReads.has(createHash('sha256').update(regular(directory, providerReadFiles[0])).digest('hex')); }
 catch { return false; }
}

// From 0.2.194 through 0.2.233 the mail input matches, but ownerDeploy has
// no kit marker and its uploader cannot record inheritance. Match both files
// of each released pair (factory then kit), including for wrapped calls.
const ownerFactory = 'cli/deploy.mjs';
export const ownerKit = 'modules/deploy-kit/owner-cli.mjs';
const unmarkedOwners = new Set([
 '46cf19ec962a734c5cafb7946f41fb68819cc7fc411dd4d774e481a3cfb58a34', // 0.2.194
 'f07096dc6c332103598b73912a9d1120364f1f36004950cf65a93b64c3b71fb0', // 0.2.195
 '0af4220c6c9ca9a19e42cde6d2b65b514cafb31018dc155ea3fd64edb0e32318', // 0.2.197
 'a8b671ceea20ff4c48b50aa18737397511045702a598237d3655cbaa70ba4b37', // 0.2.201
 '78039b38b84fdefe7c76aebd716ea54dba50d8e24dd1bf82579433496bf0d9b0', // 0.2.211
 '5779afdfb991f4827a0e5d2bbb0d66180dff7ed4b7ba242ad74825f5f8ddcceb', // 0.2.212
 '759997ac598e0479c898294ee4218424add3c9f982a796ac4fd906604e636dad', // 0.2.214
 'e158a04e42a525b30b3852e9729ecec046e33dd10da54bdb901a06d37e708591', // 0.2.215
 '66d34190c2fa0f211a0708f902d4d220b63f8a9a666d874a5bb13fd85ccc4879', // 0.2.226
 '0522f4a772fe6fb29d6c75f765efee490785cd09e9bd3f13776b6c260842cbca', // 0.2.228
 '19a331a4ee56e76ec95914f314b0236d1a6f7979a0bbec8aebc12f0d39991972', // 0.2.229
 '7751bce6b4a3f9f322eb5656d31f47dfa39dc6cdc3120e7e99665a669aac4de0', // 0.2.230
]);
export function unmarkedOwnerKit(directory) {
 try {
  const hash = createHash('sha256');
  for (const path of [ownerFactory, ownerKit]) hash.update(regular(directory, path));
  return unmarkedOwners.has(hash.digest('hex'));
 } catch { return false; }
}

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
