import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOMAIN_MAIL_INPUT, ownerDeploy } from './deploy.mjs';

// Released pins predate an identity marker. Compare the actual callback with
// one made by the checkout's own exported factory. Function metadata is also
// used by seed wrappers and copying it does not copy the implementation.
export async function pinnedOwnerController(root, deploy) {
 if (typeof deploy !== 'function' || !deploy.managesHostedOwner || typeof deploy.declaration !== 'string') return false;
 let entry;
 try { entry = createRequire(join(root, 'package.json')).resolve('@runeditrun/rer/deploy'); }
 catch (error) {
  if (error.code === 'MODULE_NOT_FOUND' || error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') return false;
  throw error;
 }
 const pinned = await import(pathToFileURL(entry));
 if (typeof pinned.ownerDeploy !== 'function' || pinned.ownerDeploy === ownerDeploy) return false;
 const source = fn => Function.prototype.toString.call(fn);
 // The mail-input parser is imported by the uploader. Identical factory text
 // alone does not establish that the installed kit understands this input.
 // A mail-compatible pin can still predate inheritance receipts. Only the
 // installed launcher supplies the kit for those released factory/kit pairs.
 if (!deploy.usesOwnerDeployKit && pinned.DOMAIN_MAIL_INPUT === DOMAIN_MAIL_INPUT) {
  const launcher = new URL('../global/checkout.mjs', import.meta.url);
  if (!existsSync(launcher) || !(await import(launcher.href)).unmarkedOwnerFactory(root, entry)) return false;
 }
 const original = pinned.ownerDeploy(deploy.declaration, {});
 return source(deploy) === source(original);
}

// The Business sender request first shipped in rer 0.2.138. A routed deploy of a checkout whose installed rer is 0.2.138
// or later asks for a sender as its pin did (true). Below 0.2.138 it asks only on the first deploy, when no Worker exists
// yet ('first'): every released seed pinned there sends through the relay its own mail code already supports, and a
// Worker those pins already deployed keeps the mail its owner gave it. The version is read beside the entry the pin
// exports as ./deploy, because not every pin exports its package.json.
export function pinnedSenderAcquisition(root) {
 let directory;
 try { directory = dirname(createRequire(join(root, 'package.json')).resolve('@runeditrun/rer/deploy')); }
 catch { return 'first'; }
 for (let up = 0; up < 4; up++, directory = dirname(directory)) {
  let manifest;
  try { manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')); } catch { continue; }
  if (manifest.name !== '@runeditrun/rer') continue;
  const core = /^(\d+)\.(\d+)\.(\d+)/.exec(manifest.version ?? '')?.slice(1).map(Number);
  return Boolean(core) && (core[0] > 0 || core[1] > 2 || core[1] === 2 && core[2] >= 138) || 'first';
 }
 return 'first';
}
