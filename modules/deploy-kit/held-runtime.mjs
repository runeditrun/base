import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { regularBytes } from './artifact.mjs';
import { assert, hash } from './validation.mjs';

// The controller and its child can both report the same package version while
// running different kits. Measure the selected kit in each verified process.
// The signer must pin the approved digest independently of both reports.
export async function heldOwnerKit() {
  const owner = await import('./owner.mjs');
  const kit = await import('./index.mjs');
  for (const name of ['ownerDeployHeld', 'ownerActivateHeld']) {
    assert(typeof owner[name] === 'function' && owner[name] === kit[name], 'held-exports-required');
  }
  const files = (await readdir(import.meta.dirname)).filter(name => name.endsWith('.mjs')).sort();
  const entries = [];
  for (const name of files) entries.push([name, hash(await regularBytes(join(import.meta.dirname, name)))]);
  return hash(entries);
}
