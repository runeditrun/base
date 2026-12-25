import { hash, identifier, stable, uuid } from './validation.mjs';
import { activeWorker, deployedFingerprint } from './worker.mjs';
import { pairedBindings } from './pairing-inputs.mjs';
import { pairingProof, recordProof } from './pairing-proof.mjs';

export const settingsAdoptionNote = 'settings-only change adopted';
export const unpairedNote = 'the Business trust was deleted in Cloudflare, so this tool is no longer paired; nothing else changed and it carries on without it. Run rer deploy --unpair once: it ends the rules for agents that Business left in the tool';
export const unpairingNote = 'part of the Business trust was deleted in Cloudflare; nothing else changed, and this deploy takes off the rest';

export const redeployedNote = 'the recorded version serves again under a new deployment; nothing else changed';

export function workerReplacementRecovery(deploy, error) {
  if (error?.wentBack) {
    const {serving, recorded, putBack} = error.wentBack;
    const went = `This Worker went back in Cloudflare to version ${serving}, older than version ${recorded}, which rer deployed last.`;
    const again = `deploy version ${recorded} again at 100% in Cloudflare (Workers & Pages, this Worker, Deployments)`;
    if (putBack) return `${went} To carry on from version ${serving}, run ${deploy.replace(/ --answers (?:'[^']*'|\S+)| --unpair\b/g, '')} --put-back ${serving}: rer checks it and records that deployment without deploying again. To return to version ${recorded} instead, ${again}. Then run ${deploy} to publish this checkout.`;
    return `${went} First ${again}. Then run ${deploy} to publish this checkout.`;
  }
  if (error?.trustLeft) return `Only part of the Business trust was deleted from this Worker in Cloudflare: ${error.trustLeft.join(', ')} ${error.trustLeft.length > 1 ? 'are' : 'is'} still set, and nothing else changed. To finish ending the trust, run ${deploy} --unpair. Or delete ${error.trustLeft.length > 1 ? 'those' : 'that one'} there too (Workers & Pages, this Worker, Settings, Variables and Secrets), then run ${deploy}: it records the tool as unpaired and carries on.`;
  return `For a settings-only change, ${deploy} automatically records the new deployment when the script and bindings match, or when the Business trust's five settings are gone and nothing else changed. If the Worker was replaced or its bindings changed, use the checkout that deployed the live Worker or deploy to a new environment.`;
}

function bindingSnapshot(bindings, fingerprint) {
  if (!Array.isArray(bindings) || !bindings.every(row => identifier(row?.name) && typeof row.type === 'string')
    || new Set(bindings.map(row => row.name)).size !== bindings.length || deployedFingerprint({bindings}) !== fingerprint) return null;
  return stable([...bindings].sort((a,b) => a.name.localeCompare(b.name)));
}

function runtimeSettingsChanged(before, after) {
  const valid = runtime => typeof runtime?.compatibility_date === 'string'
    && (runtime.compatibility_flags === undefined || Array.isArray(runtime.compatibility_flags));
  if (!valid(before) || !valid(after)) return false;
  const split = ({limits,usage_model,compatibility_date,compatibility_flags = [],...resources}) =>
    ({settings:{limits:limits ?? null,usage_model,compatibility_date,compatibility_flags:[...compatibility_flags].sort()},resources});
  const prior = split(before), current = split(after);
  return stable(prior.resources) === stable(current.resources) && stable(prior.settings) !== stable(current.settings);
}

async function versionEvidence(read) {
  try { return await read(); }
  catch (error) { if (error.status === 404) return null; throw error; }
}

// The legacy version endpoint exposes the script ETag. If it changed, compare
// the entry point and every module using Cloudflare's version-addressed API.
export async function scriptContent(api, worker, versionId) {
  const version = await versionEvidence(() => api.request(`/workers/workers/${worker}/versions/${versionId}?include=modules`));
  if (version?.id !== versionId || typeof version.main_module !== 'string' || !Array.isArray(version.modules)
    || !version.modules.every(row => typeof row?.name === 'string' && typeof row.content_type === 'string' && typeof row.content_base64 === 'string')
    || new Set(version.modules.map(row => row.name)).size !== version.modules.length
    || !version.modules.some(row => row.name === version.main_module)) return null;
  const modules = version.modules.map(row => ({name:row.name,type:row.content_type,base64:row.content_base64}));
  return hash({entry:version.main_module,assets:version.assets?.config,modules:modules.sort((a,b) => a.name.localeCompare(b.name))});
}

// The receipt's own version, read back from Cloudflare, when a different one serves.
async function recordedVersion(api, worker, {accountId, worker:recordedWorker, receipt}, live) {
  const {provider, fingerprint} = receipt;
  if (!live || !uuid(provider?.versionId) || !uuid(provider.deploymentId) || typeof provider.etag !== 'string' || !provider.etag
    || live.versionId === provider.versionId || live.deploymentId === provider.deploymentId
    || accountId !== api.accountId || recordedWorker !== worker
    || receipt.accountId !== undefined && receipt.accountId !== accountId || receipt.worker !== undefined && receipt.worker !== worker
    || typeof fingerprint !== 'string' || !fingerprint) return null;
  const anchor = await versionEvidence(() => api.request(`/workers/scripts/${worker}/versions/${provider.versionId}`));
  return anchor?.id === provider.versionId && anchor.resources?.script?.etag === provider.etag ? anchor : null;
}

// Service props can be absent in version readbacks even when set on upload.
const keepsServiceProps = (receipt, bindings) => (receipt.config?.services ?? []).every(({binding,props}) => props === undefined
  || stable(props) === stable(bindings.find(row => row.name === binding)?.props));
const sameScript = async (api, worker, before, after) => {
  const [prior, current] = await Promise.all([scriptContent(api,worker,before),scriptContent(api,worker,after)]);
  return Boolean(prior) && prior === current;
};

/** Read-only proof of a settings change from the receipt's exact historical
 * version. PATCH can drop the version message, but must keep the build binding.
 * Opaque bindings are compared by the identities Cloudflare returns. */
export async function settingsSuccessor(api, worker, state, live) {
  const {receipt} = state, {provider, fingerprint} = receipt;
  const anchor = await recordedVersion(api, worker, state, live);
  const path = `/workers/scripts/${worker}/versions`;
  const prior = anchor?.resources, current = live?.version.resources;
  if (!anchor || !runtimeSettingsChanged(prior.script_runtime,current.script_runtime)) return null;
  const bindings = bindingSnapshot(prior.bindings,fingerprint);
  if (!bindings || bindings !== bindingSnapshot(current.bindings,fingerprint) || bindings !== bindingSnapshot(live.settings.bindings,fingerprint)) return null;
  if (!keepsServiceProps(receipt, current.bindings)) return null;

  const annotation = key => live.version.annotations?.[key] ?? live.settings.annotations?.[key];
  const message = annotation('workers/message');
  if (message !== undefined && message !== anchor.annotations?.['workers/message']) return null;
  if (['upload','version_upload','secret','rollback','promotion'].includes(annotation('workers/triggered_by'))) return null;
  // An intervening version could have changed an opaque binding even though
  // the successor's visible binding identities still match the receipt.
  const versions = (await api.request(path))?.items;
  if (versions?.[0]?.id !== live.versionId || versions?.[1]?.id !== provider.versionId) return null;

  if (live.etag !== provider.etag && !await sameScript(api,worker,provider.versionId,live.versionId)) return null;
  const confirmed = await activeWorker(api,worker);
  return confirmed?.versionId === live.versionId && confirmed.deploymentId === live.deploymentId && confirmed.etag === live.etag
    && bindings === bindingSnapshot(confirmed.settings.bindings,fingerprint) ? confirmed : null;
}

// The trust settings `after` lacks and `before` held, when that is all that differs between two versions' bindings.
function trustGone(before, after, fingerprint) {
  if (!Array.isArray(before) || !Array.isArray(after)) return null;
  const names = new Set(after.map(row => row?.name)), gone = before.filter(row => !names.has(row?.name));
  if (!gone.length || !gone.every(row => row?.name === pairingProof || pairedBindings.includes(row?.name))) return null;
  const kept = bindingSnapshot(before.filter(row => names.has(row?.name)),fingerprint);
  return kept && kept === bindingSnapshot(after,fingerprint) ? gone : null;
}

/** Read-only proof that the owner deleted Business trust settings from this Worker in Cloudflare and changed nothing
 * else: every version since the recorded one runs the same script with the same runtime settings, and lacks one or more
 * trust settings the version before it held. That rules out an opaque secret changed on the way. `left` names the
 * trust settings that still serve; `live` is the confirmed deployment. */
export async function deletedTrust(api, worker, state, live) {
  const {receipt} = state, {provider, fingerprint} = receipt;
  const anchor = await recordedVersion(api, worker, state, live);
  if (!anchor) return null;
  const path = `/workers/scripts/${worker}/versions`;
  const since = (await api.request(path))?.items?.map(row => row?.id) ?? [], at = since.indexOf(provider.versionId);
  // Each step deletes at least one of the five, or the proof secret that goes with them.
  if (at < 1 || at > pairedBindings.length + 1 || since[0] !== live.versionId) return null;
  let before = anchor;
  for (const id of since.slice(0,at).reverse()) {
    const after = id === live.versionId ? live.version : await versionEvidence(() => api.request(`${path}/${id}`));
    const prior = before.resources, current = after?.resources;
    const gone = after?.id === id && trustGone(prior.bindings,current?.bindings,fingerprint);
    if (!gone || stable(prior.script_runtime) !== stable(current.script_runtime)) return null;
    const annotation = key => after.annotations?.[key] ?? (after === live.version ? live.settings.annotations?.[key] : undefined);
    const message = annotation('workers/message'), trigger = annotation('workers/triggered_by');
    if (message !== undefined && message !== anchor.annotations?.['workers/message']) return null;
    if (['upload','version_upload','rollback','promotion'].includes(trigger) || trigger === 'secret' && !gone.every(row => row.type === 'secret_text')) return null;
    if (current.script?.etag !== prior.script?.etag && !await sameScript(api,worker,before.id,id)) return null;
    before = after;
  }
  const served = bindingSnapshot(live.version.resources.bindings,fingerprint);
  if (served !== bindingSnapshot(live.settings.bindings,fingerprint) || !keepsServiceProps(receipt,live.version.resources.bindings)) return null;
  const confirmed = await activeWorker(api,worker);
  if (confirmed?.versionId !== live.versionId || confirmed.deploymentId !== live.deploymentId || confirmed.etag !== live.etag
    || served !== bindingSnapshot(confirmed.settings.bindings,fingerprint)) return null;
  return {left:live.version.resources.bindings.filter(row => pairedBindings.includes(row.name)).map(row => row.name), live:confirmed};
}

/** Whether `live` is a later deployment of the recorded version: the history must still hold the recorded deployment of
 * that version below the one that serves. */
export async function laterDeployment(api, worker, {versionId, deploymentId}, live) {
  const deployments = (await api.request(`/workers/scripts/${worker}/deployments`))?.deployments;
  if (live.versionId !== versionId || !Array.isArray(deployments) || deployments[0]?.id !== live.deploymentId) return false;
  const recorded = deployments.slice(1).find(row => row?.id === deploymentId)?.versions;
  return recorded?.length === 1 && recorded[0].version_id === versionId;
}

/** Whether the recorded version itself serves again, under a later deployment made in Cloudflare. A version's script,
 * bindings and secrets never change, so only its deployment ID is new to the record. */
export async function redeployedVersion(api, worker, {receipt}, live) {
  const {provider, fingerprint} = receipt;
  if (!live || live.versionId !== provider?.versionId || live.etag !== provider.etag || live.deploymentId === provider.deploymentId) return false;
  const served = bindingSnapshot(live.version.resources?.bindings,fingerprint);
  return Boolean(served) && served === bindingSnapshot(live.settings.bindings,fingerprint) && laterDeployment(api, worker, provider, live);
}

/** The way back for a Worker that serves a version older than the recorded one: a rollback in Cloudflare. `putBack`
 * says it is the version rer's record can go back to: `--put-back` then checks it and records its deployment. Null for any other difference. */
export async function wentBack(api, worker, state, live) {
  if (!await recordedVersion(api, worker, state, live)) return null;
  const versions = (await api.request(`/workers/scripts/${worker}/versions`))?.items?.map(row => row?.id) ?? [];
  const {provider, previous} = state.receipt, at = versions.indexOf(provider.versionId);
  if (at < 0 || versions.indexOf(live.versionId) <= at) return null;
  return {serving:live.versionId, recorded:provider.versionId, putBack:previous?.provider?.versionId === live.versionId};
}

/** What the record holds of a pairing goes with it: its variables, its secret names and the installer key the paired
 * Business was given. A Business paired later starts from its own trust file. */
export function forgetPairing(state) {
  const {receipt} = state;
  if (receipt.config?.vars) {
    for (const name of pairedBindings) delete receipt.config.vars[name];
    receipt.configSha256 = hash(receipt.config);
  }
  if (Array.isArray(receipt.secrets)) receipt.secrets = receipt.secrets.filter(name => !pairedBindings.includes(name));
  delete state.installerKey;
  recordProof(state);
  state.unpaired = true;
}

/** Whether the record says the pairing was ended and this live Worker still has none. */
export const unpairedWorker = (state, live) => state.unpaired === true && Boolean(live)
  && !live.settings.bindings.some(row => pairedBindings.includes(row.name));
