import { createHash, createECDH, randomUUID, webcrypto } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { agentGrantCommand } from '../../cli/agent-grant.mjs';
import { shared } from '../../cli/shared.mjs';
import { installerAuthority, installationBinding } from './installer-authority.mjs';
import { assert, hash } from './validation.mjs';

const binding = 'RER_AGENT_INSTALLER_KEYS';

async function publicRing(file) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    assert(info.isFile() && info.uid === process.getuid() && (info.mode & 0o777) === 0o600
      && info.size < 4096 && info.nlink === 1, 'installer-private-key-unavailable');
    const {kid, jwk} = JSON.parse(await handle.readFile('utf8'));
    await webcrypto.subtle.importKey('jwk', jwk, {name:'ECDSA', namedCurve:'P-256'}, false, ['sign']);
    const ec = createECDH('prime256v1');
    ec.setPrivateKey(Buffer.from(jwk.d, 'base64url'));
    const point = ec.getPublicKey();
    const pub = {crv:'P-256', kty:'EC', x:point.subarray(1,33).toString('base64url'), y:point.subarray(33).toString('base64url')};
    const expected = createHash('sha256').update(JSON.stringify(pub)).digest('base64url').slice(0,22);
    assert(kid === expected && Object.keys(pub).every(name => jwk[name] === pub[name]), 'installer-private-key-unavailable');
    return {kid, ring:JSON.stringify({[kid]:pub})};
  } catch {
    throw new Error('installer-private-key-unavailable');
  } finally { await handle.close(); }
}

// Called under the existing owner-state lock after the authenticated Worker and
// its claimed installation were checked. Publish a complete private file before
// the first upload can reach the provider, including if its response gets lost.
export async function provisionInstallerKey({target, plan, live, state, statePath, save, signal}) {
  const authority = await installerAuthority({target, plan, live, state, signal});
  const ident = hash(authority);
  const keyFile = target.environment + '.installer-' + ident + '.key.json';
  const dir = dirname(statePath);
  assert(basename(statePath) === target.environment + '.json' && basename(dir) === 'deploy' && basename(dirname(dir)) === '.rer', 'installer-custody-unavailable');
  for (const path of [dirname(dir), dir, statePath]) {
    const stat = await lstat(path);
    assert(stat.uid === process.getuid() && !(stat.mode & 0o022) &&
      (path === statePath ? stat.isFile() && stat.nlink === 1 : stat.isDirectory()), 'installer-custody-unavailable');
  }
  const {privateDirectory} = await shared('private-files.mjs');
  await privateDirectory(dirname(dirname(dir)), ['.rer','deploy']);
  const file = join(dir, keyFile), recorded = state.installerKey;
  const existing = installationBinding(live, binding);
  if (recorded) assert(recorded.keyFile === keyFile, 'installer-manager-mismatch');
  let key;
  try { key = await publicRing(file); }
  catch (error) {
    if (error.code !== 'ENOENT' || existing !== undefined || recorded || state.receipt.config.vars?.[binding] !== undefined)
      throw new Error('installer-private-key-unavailable');
    const stage = join(dir, '.installer-' + randomUUID() + '.tmp');
    try {
      await agentGrantCommand(['key','--out',stage], {log() {}});
      const handle = await open(stage, constants.O_RDWR | constants.O_NOFOLLOW);
      try { await handle.sync(); } finally { await handle.close(); }
      // The canonical environment state lock serializes promotion and recovery.
      await rename(stage, file);
      const directory = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY);
      try { await directory.sync(); } finally { await directory.close(); }
    } finally { await unlink(stage).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    key = await publicRing(file);
  }
  assert(!recorded || recorded.kid === key.kid, 'installer-private-key-mismatch');
  assert(existing === undefined ? state.receipt.config.vars?.[binding] === undefined : existing === key.ring, 'installer-key-binding-mismatch');
  if (!recorded) {
    state.installerKey = {keyFile, kid:key.kid, job:plan.installerJob};
    await save();
  }
  return key.ring;
}
