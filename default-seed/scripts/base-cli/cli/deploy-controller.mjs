import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ownerDeploy } from './deploy.mjs';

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
 // A second installation of the current controller can run its own deploy,
 // including its usual Business mail behavior.
 if (source(pinned.ownerDeploy) === source(ownerDeploy)) return false;
 const original = pinned.ownerDeploy(deploy.declaration, {});
 return source(deploy) === source(original);
}
