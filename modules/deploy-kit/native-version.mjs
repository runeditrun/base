import { checkPutBackSettings, unprovenSettings } from './put-back-settings.mjs';
import { pairedBindings } from './pairing-inputs.mjs';
import { pause } from './cancellation.mjs';
import { assert, uuid } from './validation.mjs';
import { definiteProviderRefusal } from './provider.mjs';
import { assertNoPendingPutBack, readOwnerState, sameDeployment, uploadMessage, withScopeHints, withSettledLists, withStateLock, writeOwnerState } from './owner.mjs';
import { readinessWindow } from './readiness-window.mjs';
import { readUploadedVersion } from './uploaded-worker.mjs';

/* Existing-installation updates for native adapters (`rer deploy --version-only` and `--put-back VERSION_ID`).
 * A version-only update uploads a Worker version without deploying it, then deploys exactly that
 * version at 100%. A put-back deploys the version the ownership record held before the last
 * update. Neither changes the Worker's script-level triggers: its routes, custom domains, cron
 * schedules, queue consumers and workers.dev setting stay as the installation has them.
 *
 * What serves is the sole 100% deployment, and its bindings are read from that version
 * (/versions/<id>). The script-level settings name the latest upload even before it serves, so
 * they never qualify a version here.
 *
 * Custody stays rer's ownership record (owner.mjs): the receipt names the serving version,
 * deployment and etag after every activation, so `rer signin` and later deploys verify the
 * Worker they find. Before any write the record journals the intended change and the receipt it
 * replaces (`versionUpdate`); a run that stopped is settled by the next one, which adopts an
 * activation that landed or starts again from the version that still serves. */

const human = (code, message, fields) => Object.assign(new Error(message), {code, ...fields});
const identity = version => ({versionId:version.versionId, deploymentId:version.deploymentId, etag:version.etag});
const withoutPrevious = ({previous: _, settingsInheritance: __, ...receipt}) => receipt;

/** One Worker version as Cloudflare holds it, with that version's own bindings. */
export async function readVersion(api, worker, versionId, deploymentId) {
  const version = await api.request(`/workers/scripts/${worker}/versions/${versionId}`);
  return versionIdentity(version, versionId, deploymentId);
}

function versionIdentity(version, versionId, deploymentId) {
  assert(version?.id === versionId && typeof version.resources?.script?.etag === 'string' && version.resources.script.etag
    && Array.isArray(version.resources.bindings), 'invalid-active-version');
  return {versionId, deploymentId, etag:version.resources.script.etag, annotations:version.annotations ?? {}, bindings:version.resources.bindings};
}

async function readFreshVersion(api, worker, versionId, {clock, sleep, signal}) {
  const window = readinessWindow({clock, sleep, signal}).begin();
  try { return versionIdentity(await readUploadedVersion(api, worker, versionId, window), versionId); }
  catch (error) {
    if (error.code !== 'uploaded-worker-timeout') throw error;
    throw human(error.code, `${error.detail} rer did not activate it.`);
  }
}

/** The version that serves all traffic: the sole 100% version of the newest deployment. */
export async function servedVersion(api, worker) {
  const result = await api.request(`/workers/scripts/${worker}/deployments`);
  assert(Array.isArray(result?.deployments) && result.deployments.length > 0, 'invalid-deployments');
  const [deployment] = result.deployments;
  assert(uuid(deployment.id) && deployment.versions?.length === 1 && deployment.versions[0].percentage === 100
    && uuid(deployment.versions[0].version_id), 'mixed-or-invalid-deployment');
  return readVersion(api, worker, deployment.versions[0].version_id, deployment.id);
}

/** A plain-text binding of one version. */
export const versionText = (version, name) => version.bindings.find(row => row.name === name && row.type === 'plain_text')?.text;

const databases = version => version.bindings.filter(row => row.type === 'd1').map(row => `${row.name}=${row.id}`).sort().join(',');

const fingerprinted = (version, fingerprint) => versionText(version, 'RER_DEPLOY_FINGERPRINT') === fingerprint;
// A fresh upload carries both rer marks. A recorded version may be one rer made by changing a
// secret (the setup token's retirement), which keeps the build binding but not the upload message.
const carries = (version, fingerprint) => fingerprinted(version, fingerprint) && version.annotations['workers/message'] === uploadMessage(fingerprint);

/** A version may serve this installation only on the D1 databases this record created and the
 * serving version binds. */
function assertSameDatabases(state, worker, served, next) {
  const owned = new Set(Object.values(state.owned.d1).filter(entry => entry.status === 'created').map(entry => entry.id));
  const foreign = served.bindings.filter(row => row.type === 'd1' && !owned.has(row.id)).map(row => row.name);
  if (foreign.length) throw human('wrong-installation', `Worker ${worker} serves D1 binding ${foreign.join(', ')} on a database this deployment record did not create, so rer changed nothing. Run this command from the checkout that installed it.`);
  if (databases(next) !== databases(served)) throw human('database-changed', `Version ${next.versionId} of Worker ${worker} binds different D1 databases (${databases(next) || 'none'}) from the serving version (${databases(served) || 'none'}), so rer did not activate it. A version-only change keeps the installation's databases.`, {fullDeploy:true});
}

/** The serving version, once the record proves it is this installation's: settles a journaled
 * change an earlier run left, then requires the receipt's exact identity. */
async function settle(api, target, state, save, {commands, notice, putBack}) {
  const {worker} = target;
  assertNoPendingPutBack(state);
  if (!state.receipt || state.owned.worker?.status !== 'created')
    throw human('not-installed', `This checkout has no completed deployment of Worker ${worker}, so there is no installation to update and rer changed nothing. ${commands.install}`);
  if (state.pendingUpload || state.pendingSecret)
    throw human('unsettled-deploy', `An earlier deploy of Worker ${worker} did not finish, so rer changed nothing. Run ${commands.deploy} to finish it first.`);
  let served;
  try { served = await servedVersion(api, worker); }
  catch (error) {
    if (error.status === 404) throw human('owned-resource-missing', `Worker ${worker} is recorded as installed, but Cloudflare no longer has it, so rer changed nothing.`);
    throw error;
  }
  const journal = state.versionUpdate;
  if (journal) {
    if (putBack && (journal.kind !== 'put-back' || journal.versionId !== putBack))
      throw human('unsettled-deploy', 'Keep the deployment record and finish the interrupted version change before requesting a different put-back.');
    const before = journal.previous.provider;
    if (journal.versionId && served.versionId === journal.versionId && served.deploymentId !== before.deploymentId && fingerprinted(served, journal.receipt.fingerprint)) {
      state.receipt = {...journal.receipt, provider:identity(served), previous:journal.previous};
      delete state.versionUpdate; await save();
      notice(`Worker ${worker}: the interrupted ${journal.kind} had activated version ${served.versionId} (deployment ${served.deploymentId}); the record now names it.`);
    } else if (!putBack && sameDeployment(served, before)) {
      delete state.versionUpdate; await save();
      notice(`Worker ${worker}: the interrupted ${journal.kind} did not activate a version; version ${served.versionId} still serves, unchanged.`);
    }
  }
  if (!sameDeployment(served, state.receipt.provider)) {
    throw human('owned-resource-replaced', `Worker ${worker} serves version ${served.versionId} (deployment ${served.deploymentId}), but this deployment record names version ${state.receipt.provider?.versionId ?? 'unknown'} (deployment ${state.receipt.provider?.deploymentId ?? 'unknown'}), so rer cannot prove this checkout installed what serves and changed nothing. Run this command from the checkout that deployed the serving version.`);
  }
  return served;
}

/** Deploy exactly `version` at 100% and read it back as the sole serving version. A lost response
 * is settled by the readback; a definite refusal changed nothing. */
export async function activateVersion(api, worker, version, {readbackMs = 60000, clock = () => performance.now(), sleep, signal, commands}) {
  try {
    await api.request(`/workers/scripts/${worker}/deployments`, {method:'POST', step:'activating the version',
      body:{strategy:'percentage', versions:[{version_id:version.versionId, percentage:100}]}});
  } catch (error) {
    if (definiteProviderRefusal(error)) throw error;
  }
  const start = clock();
  for (let delay = 500; ; delay = Math.min(delay * 2, 4000)) {
    const served = await servedVersion(api, worker);
    if (served.versionId === version.versionId && served.etag === version.etag) return served;
    if (clock() - start + delay > readbackMs)
      throw human('activation-unconfirmed', `Cloudflare did not show version ${version.versionId} of Worker ${worker} as the sole serving version within ${Math.round(readbackMs / 1000)} seconds. Retry ${commands.again} for version ${version.versionId} to reconcile the recorded activation.`);
    await pause(delay, signal, sleep);
  }
}

/** The adapter's own judgement of an update. `fullDeploy` tells `rer deploy` that nothing was migrated or
 * activated and that a full deploy applies what this update may not change. A provider failure is not a judgement. */
async function judged(run) {
  try { await run(); }
  catch (error) {
    throw error instanceof Error && error.status === undefined ? Object.assign(error, {fullDeploy:true}) : error;
  }
}

async function assertStillServing(api, worker, served, when) {
  const current = await servedVersion(api, worker);
  if (!sameDeployment(current, served))
    throw human('owned-resource-replaced', `Worker ${worker} moved from deployment ${served.deploymentId} to ${current.deploymentId} (version ${current.versionId}) ${when}. Rer left that deployment serving.`);
}

// Other checkouts have independent locks. Re-read the full deployment identity after
// preparation and journaling, immediately before posting the new deployment.
async function activateAndRecord(api, worker, state, save, served, version, timing) {
  try { await assertStillServing(api, worker, served, 'before activation'); }
  catch (error) {
    if (error.code === 'owned-resource-replaced') { delete state.versionUpdate; await save(); }
    throw error;
  }
  const live = await activateVersion(api, worker, version, timing);
  state.receipt = {...state.versionUpdate.receipt, provider:identity(live), previous:state.versionUpdate.previous};
  delete state.versionUpdate;
  await save();
  return state.receipt;
}

function options({api: provider, target, statePath, commands = {}, readbackMs = 60000, clock = () => performance.now(), sleep, signal, notice = console.error}) {
  const api = withSettledLists(withScopeHints(provider), {signal});
  assert(target?.accountId === api.accountId, 'owner-account-mismatch');
  assert(typeof statePath === 'string' && statePath, 'missing-owner-state');
  const text = {deploy:'the standard deploy command', install:'Install it with the standard deploy command, or run this command from the checkout that installed it.', again:'the same command', ...commands};
  return {api, target, statePath, commands:text, readbackMs, clock, sleep, signal, notice};
}

/** `rer deploy --version-only` for a native adapter: settle and verify custody,
 * `upload` (a version upload that does not deploy, with both rer marks for `fingerprint`;
 * returns its version id), verify that version, journal the update, `prepare` (the adapter's
 * additive migrations on the installation's databases), activate the version and record it.
 * Every refusal comes before `prepare`, so a refused update leaves the data and the record alone.
 * Only an uploader that inherited all held secrets without sending replacements
 * may return {versionId, inheritedFrom:served.versionId} to authorize put-back
 * with opaque bindings. A bare id proves the upload only. `check(served)`
 * verifies the installation; `check(candidate, served)` can compare its settings. `receipt` holds the
 * adapter's own receipt fields (origin, source). Returns the new receipt; `unchanged` when this
 * build already serves. */
export async function nativeVersionUpdate({fingerprint, receipt = {}, check = () => {}, prepare = async () => {}, upload, ...rest}) {
  assert(typeof fingerprint === 'string' && /^[A-Za-z0-9._:-]{8,128}$/.test(fingerprint), 'invalid-upload-fingerprint');
  assert(typeof upload === 'function', 'missing-native-upload');
  const {api, target, statePath, commands, notice, ...timing} = options(rest);
  return withStateLock(statePath, async () => {
    const state = await readOwnerState(statePath, target);
    const save = () => writeOwnerState(statePath, state);
    const served = await settle(api, target, state, save, {commands, notice});
    await judged(() => check(served));
    if (state.receipt.fingerprint === fingerprint && fingerprinted(served, fingerprint)) return {...state.receipt, unchanged:true};
    // An uploaded version serves nobody until it is activated, so it is judged in full before the data changes.
    const result = await upload(served);
    const versionId = typeof result === 'string' ? result : result?.versionId;
    assert(uuid(versionId), 'invalid-uploaded-version');
    const uploaded = await readFreshVersion(api, target.worker, versionId, timing);
    if (!carries(uploaded, fingerprint))
      throw human('upload-unmarked', `Uploaded version ${versionId} of Worker ${target.worker} does not carry RER_DEPLOY_FINGERPRINT ${fingerprint} and message ${uploadMessage(fingerprint)}, so rer did not activate it. Version ${served.versionId} still serves.`);
    assertSameDatabases(state, target.worker, served, uploaded);
    await judged(() => check(uploaded, served));
    await assertStillServing(api, target.worker, served, 'before the update');
    const {settingsInheritance: _, ...fields} = receipt;
    state.versionUpdate = {kind:'update', versionId, previous:withoutPrevious(state.receipt), startedAt:new Date().toISOString(),
      receipt:{...fields, fingerprint, ...(result?.inheritedFrom === served.versionId ? {settingsInheritance:{from:served.versionId, to:versionId}} : {})}};
    await save();
    await prepare(served);
    return activateAndRecord(api, target.worker, state, save, served, uploaded, {...timing, commands});
  });
}

/** Restore the named version on the installation's databases. It must be the recorded
 * previous version or already serving, including after an interrupted activation. */
export async function nativePutBack({versionId, check = () => {}, ...rest}) {
  if (!uuid(versionId)) throw human('invalid-put-back-version', 'Supply the Worker version ID printed in the put-back command.');
  const {api, target, statePath, commands, notice, ...timing} = options(rest);
  return withStateLock(statePath, async () => {
    const state = await readOwnerState(statePath, target);
    const save = () => writeOwnerState(statePath, state);
    const served = await settle(api, target, state, save, {commands, notice, putBack:versionId});
    await check(served);
    if (served.versionId === versionId) return {...state.receipt, unchanged:true};
    const back = state.receipt.previous;
    if (!uuid(back?.provider?.versionId) || typeof back.fingerprint !== 'string')
      throw unprovenSettings('no-recorded-version');
    if (versionId !== back.provider.versionId)
      throw human('unrecorded-version', `Worker ${target.worker} serves ${served.versionId}. Its recorded previous version is ${back.provider.versionId}. The requested version ${versionId} cannot be put back.`);
    let version;
    try { version = await readVersion(api, target.worker, back.provider.versionId); }
    catch (error) {
      if (error.status === 404) throw human('recorded-version-missing', `Cloudflare no longer has version ${back.provider.versionId} of Worker ${target.worker}, so rer changed nothing.`);
      throw error;
    }
    if (version.etag !== back.provider.etag || !fingerprinted(version, back.fingerprint))
      throw human('recorded-version-changed', `Version ${back.provider.versionId} of Worker ${target.worker} is not the version this record holds (its script etag or RER_DEPLOY_FINGERPRINT differs), so rer changed nothing.`);
    assertSameDatabases(state, target.worker, served, version);
    await check(version, served);
    // The adapter's check governs crossing first Business trust in either direction.
    const {settingsInheritance} = state.receipt;
    await checkPutBackSettings(api, target.worker, settingsInheritance, served, version, {ignored:pairedBindings, reversible:true});
    state.versionUpdate = {kind:'put-back', receipt:{...withoutPrevious(back), settingsInheritance}, versionId:version.versionId, previous:withoutPrevious(state.receipt), startedAt:new Date().toISOString()};
    await save();
    return activateAndRecord(api, target.worker, state, save, served, version, {...timing, commands});
  });
}
