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

const present = path => lstat(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
const trusted = (state, existing, ring) => existing === undefined ? state.receipt.config.vars?.[binding] === undefined : existing === ring;

async function syncDirectory(dir) {
  const directory = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY);
  try { await directory.sync(); } finally { await directory.close(); }
}

// A key made by a deploy on the company's own Cloudflare login carries no Business, and neither does one from rer
// 0.2.217 and earlier, which named the file by a hash that also held the manager's executor id. Adopt it once
// for the Business the issuer has just confirmed, only when it is this environment's key file, its key is the
// recorded one, and the Worker serves exactly that key (or no key yet); then rename it to the Business-bound name,
// over a key an earlier pairing may have left there: the record names the one in use.
// A crash after the rename leaves only the new name, which the next deploy accepts on the same checks.
async function adoptUnboundKey({dir, environment, recorded, keyFile, business, existing, state, save}) {
  const prefix = environment + '.installer-';
  assert(typeof recorded.keyFile === 'string' && recorded.keyFile.startsWith(prefix)
    && /^[0-9a-f]{64}\.key\.json$/.test(recorded.keyFile.slice(prefix.length)), 'installer-manager-mismatch');
  const from = join(dir, recorded.keyFile), to = join(dir, keyFile);
  const legacy = recorded.keyFile !== keyFile && await present(from);
  assert(legacy || await present(to), 'installer-private-key-unavailable');
  const key = await publicRing(legacy ? from : to);
  assert(key.kid === recorded.kid && trusted(state, existing, key.ring), 'installer-manager-mismatch');
  if (legacy) { await rename(from, to); await syncDirectory(dir); }
  state.installerKey = {keyFile, kid:key.kid, job:recorded.job, business};
  await save();
  return state.installerKey;
}

// Called under the existing owner-state lock after the authenticated Worker and
// its claimed installation were checked. Publish a complete private file before
// the first upload can reach the provider, including if its response gets lost.
// Under a Business grant the key is the Business's: its file name binds the issuer, Business, installation,
// origin, account, Worker, environment and job, never the computer or executor.
// Without one, the deploy runs on the company's own Cloudflare login, which can replace the Worker and its key ring
// as it is. It keeps the recorded key, whoever made it, and makes the first one under a name of its own.
export async function provisionInstallerKey({target, plan, live, state, statePath, save, signal}) {
  const authority = process.env.RER_BUSINESS_GRANT ? await installerAuthority({target, plan, live, state, signal}) : undefined;
  const named = target.environment + '.installer-' + hash(authority ?? randomUUID()) + '.key.json';
  const dir = dirname(statePath);
  assert(basename(statePath) === target.environment + '.json' && basename(dir) === 'deploy' && basename(dirname(dir)) === '.rer', 'installer-custody-unavailable');
  for (const path of [dirname(dir), dir, statePath]) {
    const stat = await lstat(path);
    assert(stat.uid === process.getuid() && !(stat.mode & 0o022) &&
      (path === statePath ? stat.isFile() && stat.nlink === 1 : stat.isDirectory()), 'installer-custody-unavailable');
  }
  const {privateDirectory} = await shared('private-files.mjs');
  await privateDirectory(dirname(dirname(dir)), ['.rer','deploy']);
  const existing = installationBinding(live, binding);
  let recorded = state.installerKey;
  if (authority && recorded) {
    if (recorded.business === undefined) recorded = await adoptUnboundKey({dir, environment:target.environment,
      recorded, keyFile:named, business:authority.business, existing, state, save});
    assert(recorded.business === authority.business && recorded.keyFile === named, 'installer-manager-mismatch');
  }
  const keyFile = recorded?.keyFile ?? named, file = join(dir, keyFile);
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
      await syncDirectory(dir);
    } finally { await unlink(stage).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    key = await publicRing(file);
  }
  assert(!recorded || recorded.kid === key.kid, 'installer-private-key-mismatch');
  assert(trusted(state, existing, key.ring), 'installer-key-binding-mismatch');
  if (!recorded) {
    state.installerKey = {keyFile, kid:key.kid, job:plan.installerJob, ...(authority ? {business:authority.business} : {})};
    await save();
  }
  return key.ring;
}
