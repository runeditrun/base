import { historicalBindings, secretNames } from './owner-secret-names.mjs';
import { stable, uuid } from './validation.mjs';

// The ID of the Business grant a deployment ran under. It opens no stored data, so a version from
// before it serves without it as it always did. No other added secret may be left behind.
const grant = 'RER_BUSINESS_GRANT';
const binds = (bindings, name) => bindings.some(row => row.name === name);

// A script PUT can keep unspecified secrets or explicitly inherit them. Never
// infer this from a later read of opaque bindings, even on the very same build.
// The grant may be written for the first time beside them: it replaces nothing.
export function inheritsSecrets(metadata, current) {
  const bindings = current?.version.resources?.bindings;
  if (!historicalBindings(bindings, {mail:true})
    || metadata.bindings.some(row => row.type === 'secret_text' && (row.name !== grant || binds(bindings, grant)))) return false;
  return bindings.filter(row => row.type === 'secret_text').every(({name}) => {
    const sent = metadata.bindings.filter(row => row.name === name);
    return sent.length ? sent.length === 1 && sent[0].type === 'inherit' : metadata.keep_bindings?.includes('secret_text');
  });
}

const release = ['RER_DEPLOY_SOURCE', 'RER_DEPLOY_FINGERPRINT', 'RER_DEPLOY_VERSION'];
const settings = (version, ignored) => version.bindings.flatMap(({name, type, text}) => {
  if (type === 'secret_text') return [[name, type]];
  if (type === 'plain_text' && !release.includes(name) && !ignored.includes(name)) return [[name, type, text]];
  return [];
}).sort(([a], [b]) => a.localeCompare(b));

export function unprovenSettings(code = 'put-back-settings-unverified') {
  return Object.assign(new Error(`${code}. Rer cannot prove the previous Worker would keep the current settings. Keep the serving Worker, deployment record, pending intent and private backups. Do not reactivate an older version or replace the record. To serve older code with the current settings, check out its commit and deploy that.`), {code});
}

const addsGrant = (current, prior) => current.bindings.some(row => row.name === grant && row.type === 'secret_text') && !binds(prior.bindings, grant);

/** The link of an upload that wrote the grant for the first time, from a receipt of an earlier rer, which recorded none
 * for it. `current` carries rer's own upload mark, which no secret change keeps, and the caller proves it
 * directly follows `prior`. Such an upload names every secret the Worker held as inherited, so only the grant is new. */
export const grantUploadLink = (current, prior, fingerprint) => addsGrant(current, prior)
  && current.annotations['workers/message'] === `rer-deploy:${fingerprint}` ? {from:prior.versionId, to:current.versionId} : undefined;

/** The link for an upload from a version that was put back: it inherits from the newest upload, the version taken back. */
export const inheritedLink = (from, to, kept) => ({from, to, ...(kept?.from === from ? {through:[kept.to, ...(kept.through ?? [])]} : {})});

/** A repeated deploy uploads again when the app's build differs each time, for example by a time it writes into a page.
 * It is still the same release: the way back stays the version before it, over an unbroken chain of inherited settings. */
export function keepWayBack(candidate, replaced) {
  const declared = ({source, config: {vars: {RER_DEPLOY_FINGERPRINT: _, ...vars}, ...config}}) => stable({source, config, vars});
  const {previous, settingsInheritance: earlier} = replaced, link = candidate.settingsInheritance;
  if (!previous || !link || earlier?.from !== previous.provider.versionId || earlier.to !== replaced.provider.versionId || declared(candidate) !== declared(replaced)) return;
  candidate.previous = previous;
  candidate.settingsInheritance = {...earlier, to:link.to, through:[earlier.to, ...(earlier.through ?? [])]};
}

/** Whether the recorded version serves because it was put back, with a newer upload above it. */
export const servesPutBack = ({provider, settingsInheritance:link}) => Boolean(link) && link.from === provider.versionId;

/** The version history (newest first) as a change to the serving version sees it. After a put-back the record's link still
 * names the version that was taken back and any taken back before it: they are newer than the one that serves, but no
 * successor of it. */
export function servingHistory(versions, receipt) {
  if (!servesPutBack(receipt)) return versions;
  const {settingsInheritance:link} = receipt, takenBack = new Set([link.to, ...(link.through ?? [])]);
  return versions.filter(row => !takenBack.has(row?.id));
}

// The upload acknowledgement binds the inheritance decision to two immutable
// versions. A secret write by an older pin can advance receipt.provider without
// dropping previous. The provider history also rules out inheriting from an
// intervening upload that was never deployed.
export async function checkPutBackSettings(api, worker, proof, current, prior, {ignored = [], reversible = false} = {}) {
  if (![current, prior].every(({bindings}) => historicalBindings(bindings, {mail:true})
    && bindings.every(row => row.type !== 'plain_text' || typeof row.text === 'string'))
    || stable(settings(current, ignored).filter(([name]) => name !== grant || !addsGrant(current, prior))) !== stable(settings(prior, ignored))) throw unprovenSettings();
  if (!current.bindings.some(row => row.type === 'secret_text')) {
    // A legacy installation with only visible settings needs no inheritance.
    if (secretNames(await api.request(`/workers/scripts/${worker}/secrets`))?.length !== 0) throw unprovenSettings();
    return;
  }
  const forward = proof?.from === prior.versionId && proof.to === current.versionId;
  const reverse = reversible && proof?.to === prior.versionId && proof.from === current.versionId;
  if ((!forward && !reverse) || current.versionId === prior.versionId) throw unprovenSettings();
  const versions = (await api.request(`/workers/scripts/${worker}/versions`))?.items;
  const index = Array.isArray(versions) ? versions.findIndex(row => row?.id === proof.to) : -1;
  if (index < 0 || ![...(proof.through ?? []), proof.from].every((id, step) => versions[index + 1 + step]?.id === id)
    || !versions.every(row => uuid(row?.id)) || new Set(versions.map(row => row.id)).size !== versions.length) throw unprovenSettings();
}
