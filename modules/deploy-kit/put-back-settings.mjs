import { historicalBindings, secretNames } from './owner-secret-names.mjs';
import { stable, uuid } from './validation.mjs';

// A script PUT can keep unspecified secrets or explicitly inherit them. Never
// infer this from a later read of opaque bindings, even on the very same build.
export function inheritsSecrets(metadata, current) {
  const bindings = current?.version.resources?.bindings;
  if (!historicalBindings(bindings, {mail:true}) || metadata.bindings.some(row => row.type === 'secret_text')) return false;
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
  return Object.assign(new Error(`${code}. Rer cannot prove the previous Worker would keep the current settings. Keep the serving Worker, deployment record, pending intent and private backups. Do not reactivate an older version or replace the record.`), {code});
}

// The upload acknowledgement binds the inheritance decision to two immutable
// versions. A secret write by an older pin can advance receipt.provider without
// dropping previous. The provider history also rules out inheriting from an
// intervening upload that was never deployed.
export async function checkPutBackSettings(api, worker, proof, current, prior, {ignored = [], reversible = false} = {}) {
  if (![current, prior].every(({bindings}) => historicalBindings(bindings, {mail:true})
    && bindings.every(row => row.type !== 'plain_text' || typeof row.text === 'string'))
    || stable(settings(current, ignored)) !== stable(settings(prior, ignored))) throw unprovenSettings();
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
  if (index < 0 || versions[index + 1]?.id !== proof.from
    || !versions.every(row => uuid(row?.id)) || new Set(versions.map(row => row.id)).size !== versions.length) throw unprovenSettings();
}
