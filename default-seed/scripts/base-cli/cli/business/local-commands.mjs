import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { loadState, loadJoinPending, loadPending, lockPairing, saveState, stateDirectory, removeStateDirectory, removeWorkFiles, deviceCredentialHandle, liveSupervisor } from './state.mjs';
import { createCredentialStore } from './keychain.mjs';
import { credentialDirectory, credentialLocation, fileCredentialStore, osStorage, stateCredentialDirectory } from './credential-file.mjs';
import { removeService, serviceStatus, stopService } from './service.mjs';
import { removePermissions, permissionsAdded } from './permissions.mjs';
import { Api, originUrl, pause } from './api.mjs';
import { loadProgress } from './progress.mjs';
import { removeCarries } from './carry-files.mjs';
import { businessCommand } from './invocation.mjs';
import { describe } from './errors.mjs';
import { supportsTaskKind } from './supervisor.mjs';
import { recoverJoinIdentity } from './join-state.mjs';

export const pairingStore = state => state.joinService ? fileCredentialStore(stateCredentialDirectory()) : createCredentialStore();

export function pairedApi(state, credential) {
 let revocation;
 const onDeviceUnauthorized = state.joinService ? () => revocation ??= cleanRevokedJoin(state) : undefined;
 return new Api(state.origin, credential, { onDeviceUnauthorized });
}

async function cleanRevokedJoin(state) {
 const unlock = await lockPairing();
 try {
  const current = await loadState();
  if (current?.executorId === state.executorId && current?.joinService === state.joinService) return await revokedByServer(current);
 } finally { await unlock(); }
}

export async function paired() {
 const state = await loadState();
 if (!state?.origin || !state.businessId || !state.executorId) throw Error(`This computer is not paired. Run ${businessCommand('connect --business ID')}; the Business Connect page names the ID.`);
 if (state.revoked) throw Error(`This computer was ${await revokedText(state)}`);
 const store = pairingStore(state);
 const credential = await store.get(deviceCredentialHandle(state));
 if (!credential) throw Error(`This computer's Business credential is missing from ${store.location}. Run ${businessCommand('disconnect')}, then run ${businessCommand('connect --business ID')}; the Connect page at ${state.origin}/business names the ID.`);
 return { state, credential, api: pairedApi(state, credential) };
}

// A service can outlive its unit file. An unreadable manager cannot
// clear the last record of it, either.
const remainingService = state => serviceStatus({ joinId: state.joinService ?? state.desktopService, checkExit: true }).catch(() => ({ unknown: true }));
const serviceLeft = service => service.installed || service.running || service.pending || service.failed || service.unknown;

// What a revoked computer still keeps here, in the words a person reads.
export async function revokedText(state, { cause = false, service } = {}) {
 const words = {
  credential: 'the local credential is still stored', vendorKeys: 'vendor keys are still stored',
  service: 'the background service may still be running', permissions: 'the added Claude Code rules are still in place',
 };
 const { leftovers = [], localOnly } = state.revoked ?? {};
 if (leftovers.includes('service')) {
  service ??= await remainingService(state);
  if (!serviceLeft(service)) delete words.service;
  else if (service.installed) words.service = 'the background service is still installed';
  else if (service.running) words.service = 'the background service is still running';
  else if (service.failed) words.service = 'the background service failed';
  else if (service.pending) words.service = 'the background service has not finished stopping';
 }
 const left = leftovers.filter(item => Object.hasOwn(words, item)).map(item => words[item]);
 const outcome = localOnly ? 'left without a local credential. Server revocation was not confirmed' : 'revoked on the server';
 if (!left.length) return state.joinService && !localOnly ? 'revoked on the server and disconnected here.' : `${outcome}. Finish with ${businessCommand('disconnect')}`;
 return `${outcome}; ${left.join(', ')}.${cause && state.revoked.cause ? `\n${state.revoked.cause}` : ''}\nRun this command in your own terminal to finish cleanup.\n  ${businessCommand('disconnect')}`;
}

/** After the server revoked this computer, remove what this session can and
 * keep a record of the rest, so status says revoked and a later disconnect
 * (outside an agent sandbox) finishes. Returns the leftovers. A joined
 * computer's service may be running this very command (its starter's
 * business call), so its files go first and it is stopped last. */
export async function forgetLocally(state, { stopRun = true, selfRemoving = false, localOnly = false } = {}) {
 const leftovers = new Set(), store = state?.origin ? pairingStore(state) : null, joinId = state?.joinService ?? state?.desktopService;
 const attempt = async (item, work) => {
  try { await work(); }
  catch (error) {
   if (item === 'service' && joinId && !selfRemoving) process.stderr.write(describe(error) + '\n');
   leftovers.add(item);
   return error;
  }
 };
 const directory = stateDirectory();
 if (stopRun) await stopSupervisor(directory);
 let removal;
 await attempt('service', async () => { removal = await removeService({ joinId, stop: !joinId }); });
 await attempt('permissions', () => removePermissions());
 const vendorKeys = [];
 for (const handle of store ? state.vendorHandles ?? [] : []) if (await attempt('vendorKeys', () => store.delete(handle))) vendorKeys.push(handle);
 const refused = store ? await attempt('credential', () => store.delete(deviceCredentialHandle(state))) : undefined;
 await removeCarries();
 const cause = refused && (refused.sandboxRefused ? `macOS Keychain refused to remove it inside this agent sandbox (security exited with status ${refused.osStatus ?? 'unknown'}).` : describe(refused));
 const remember = async items => {
  const revoked = { at: new Date().toISOString(), leftovers: items, ...(localOnly ? { localOnly } : {}), ...(cause ? { cause } : {}) };
  await saveState({ ...state, vendorHandles: vendorKeys, revoked });
  await removeWorkFiles(joinId ? ['state.json', 'permissions.json', 'service.json', 'pairing.lock'] : undefined);
 };
 if (joinId && removal?.removed) {
  // The manager may end this very process. Leave a complete retry record
  // before requesting stop, and only retire it on a confirmed exit.
  const pending = [...leftovers, 'service'];
  await remember(pending);
  const failure = await attempt('service', () => stopService({ joinId, waitForExit: !selfRemoving }));
  if (selfRemoving || failure) return pending;
 }
 if (!leftovers.size) await removeStateDirectory({ keep: joinId ? ['pairing.lock'] : [] });
 else await remember([...leftovers]);
 return [...leftovers];
}

/** The server answered 401 to this computer's own credential: it was revoked
 * (or expired). Remove the credential if this session may, and record what
 * is left so status says revoked and disconnect finishes the rest. */
export async function revokedByServer(state) {
 if (state.joinService) {
  const leftovers = await forgetLocally(state, { stopRun: false, selfRemoving: true });
  return await loadState() ?? { ...state, revoked: { leftovers } };
 }
 const leftovers = [];
 let cause;
 try { await createCredentialStore().delete(deviceCredentialHandle(state)); }
 catch (error) { leftovers.push('credential'); cause = error.sandboxRefused ? `macOS Keychain refused to remove it inside this agent sandbox (security exited with status ${error.osStatus ?? 'unknown'}).` : describe(error); }
 if (state.vendorHandles?.length) leftovers.push('vendorKeys');
 if (serviceLeft(await remainingService(state))) leftovers.push('service');
 if (await permissionsAdded()) leftovers.push('permissions');
 const saved = { ...state, revoked: { at: new Date().toISOString(), leftovers, ...(cause ? { cause } : {}) } };
 await saveState(saved);
 await removeWorkFiles(['state.json', 'permissions.json', 'service.json', 'run.lock', 'carried.json']);
 return saved;
}

async function stopSupervisor(directory) {
 const lock = join(directory, 'run.lock');
 if (!await liveSupervisor(lock)) return;
 await writeFile(join(directory, 'disconnect'), '', { mode: 0o600 });
 for (let attempt = 0; attempt < 100; attempt++) {
  if (!await liveSupervisor(lock)) { await unlink(lock).catch(error => { if (error.code !== 'ENOENT') throw error; }); return; }
  await pause(100);
 }
 throw Error('Business supervisor is still stopping. Retry disconnect shortly.');
}

// 'revoked' once the server confirms, or answers 401 for a device it already
// revoked; 'unsupported' when it refuses device revocation (403 or 404, as a
// server without this route does); otherwise 'unconfirmed'.
async function revoke(origin, credential) {
 try { return (await new Api(origin, credential).delete('/api/business/executors/self'))?.revoked === true ? 'revoked' : 'unconfirmed'; }
 catch (error) {
  if (error.status) process.stderr.write(describe(error) + '\n');
  if (!error.definiteRefusal) return 'unconfirmed';
  return error.status === 401 ? 'revoked' : [403, 404].includes(error.status) ? 'unsupported' : 'unconfirmed';
 }
}

/** Revoke on the server first, then remove the local service, rules, keys and
 * credential. When this session may not remove something (macOS refuses
 * Keychain changes inside an agent sandbox), the computer is still revoked:
 * say so, keep a record so status says revoked, name the one command that
 * finishes outside the sandbox. An unconfirmed helper stop exits 1. */
export async function disconnect(address) {
 const saved = async () => {
  const state = await loadState() ?? recoverJoinIdentity(await loadJoinPending(), address);
  if (address && state && state.origin !== originUrl(address)) throw Error('This company folder does not have a connection to that Business origin.');
  return state;
 };
 const state = await saved();
 if (!state?.joinService && !state?.desktopService) return disconnectState(state);
 const unlock = await lockPairing(AbortSignal.timeout(30_000));
 try { return await disconnectState(await saved()); }
 finally { await unlock(); }
}

async function disconnectState(state) {
 const origin = state?.origin ?? (await loadPending())?.origin;
 const page = origin && (state?.businessId ? `${origin}/business/${encodeURIComponent(state.businessId)}/settings` : `${origin}/business`);
 const store = state?.origin ? pairingStore(state) : null;
 const credential = store ? await store.get(deviceCredentialHandle(state)) : null;
 const revocation = credential ? await revoke(state.origin, credential) : 'not_sent';
 // Until the server confirms, the device stays connected: keep its credential
 // and everything else so disconnect can run again after browser revocation.
 if (revocation === 'unsupported') {
  process.stdout.write(`This computer is still connected to Business: the server would not revoke it from this computer. Revoke it in ${page}, then run ${businessCommand('disconnect')} again to remove its local service, credentials and added permissions.\n`);
  return;
 }
 if (revocation === 'unconfirmed') throw Error(`Business did not confirm revocation. This computer kept its credentials. Revocation may have taken effect. Do not repeat it. Check this computer in ${page}. A change may still be pending.`);
 const wasRevoked = Boolean(state?.revoked && !state.revoked.localOnly);
 const localOnly = revocation === 'not_sent' && !wasRevoked;
 const leftovers = await forgetLocally(state, { stopRun: !state?.joinService, localOnly });
 if (leftovers.length) {
  const saved = await loadState();
  // Never turn a failed stop into success with a second, later observation.
  const detail = await revokedText(saved, { cause: true, service: { unknown: true } });
  const message = localOnly ? `This computer was ${detail}` : `R${detail.slice(1)}\nUntil then, status says revoked; this computer can no longer reach Business.`;
  if ((state?.joinService || state?.desktopService) && leftovers.includes('service')) throw Error(message);
  process.stdout.write(message + '\n');
  return;
 }
 process.stdout.write(revocation === 'revoked'
  ? `Business disconnected. Device ${wasRevoked ? 'was already revoked' : 'revoked'}; local service, credentials and added permissions removed.\n`
  : wasRevoked ? 'Business disconnected. Device was already revoked on the server; local service, credentials and added permissions removed.\n'
  : `Business disconnected on this computer: local service, credentials and added permissions removed. Nothing was revoked: no device credential was stored here${page ? `. If this computer still shows in ${page}, revoke it there` : ''}.\n`);
 if (credential && store.location !== osStorage) process.stdout.write(`Device credential file removed from ${store.location}.\n`);
}

export async function status({ json = false } = {}) {
 const state = await loadState();
 const directory = credentialDirectory();
 if (!state?.joinService && directory !== null) await fileCredentialStore(directory).validate();
 const location = state?.joinService ? stateCredentialDirectory() : credentialLocation();
 if (!state) {
  process.stdout.write(json ? JSON.stringify({ paired: false, service: 'not_installed', current_task: null, checkpoint: null, credential_storage: location }) + '\n' : `Business: not paired.\nService: not installed.\nTask: none.\nCheckpoint: none.\nCredential storage: ${location}.\n`); return;
 }
 const store = pairingStore(state);
 const stored = !state.revoked && state.origin && await store.get(deviceCredentialHandle(state));
 const kept = stored ? store.location : location;
 // A local Stop leaves the pairing and service file intact. Check for a
 // settled state on every read, even when no cleanup is in progress.
 const service = await serviceStatus({ joinId: state.joinService ?? state.desktopService, checkExit: true }).catch(async error => {
  if (!state.revoked?.leftovers?.includes('service')) throw error;
  throw Error(`Business: ${await revokedText(state, { service: { unknown: true } })}\n${describe(error)}`);
 });
 const serviceState = service.pending ? 'pending' : service.running ? 'running' : service.installed ? 'stopped' : 'not_installed';
 const active = state.revoked ? null : (await loadProgress()).current;
 if (json) {
  process.stdout.write(JSON.stringify({ paired: Boolean(stored), ...(state.revoked && !state.revoked.localOnly ? { revoked: true } : {}), service: serviceState, current_task: supportsTaskKind(active?.kind) ? active.kind : null, checkpoint: active?.checkpoint ? { saved: true, uploaded_bytes: Number.isSafeInteger(active.uploadedBytes) ? active.uploadedBytes : 0 } : null, credential_storage: kept }) + '\n');
  return;
 }
 const pending = state.revoked || service.stopping ? 'stop pending' : 'pending';
 process.stdout.write(`Business: ${state.revoked ? await revokedText(state, { service }) : stored ? 'paired.' : 'credential missing.'}\nService: ${service.pending ? pending : service.running ? 'running' : service.installed ? 'installed, stopped' : 'not installed'}.\n`);
 process.stdout.write(`Task: ${supportsTaskKind(active?.kind) ? active.kind : 'none'}.\n`);
 process.stdout.write(`Checkpoint: ${active?.checkpoint ? 'saved' : 'none'}${Number.isSafeInteger(active?.uploadedBytes) ? `; ${active.uploadedBytes} bytes uploaded` : ''}.\n`);
 process.stdout.write(`Credential storage: ${kept}.\n`);
}
