import { nameAssetFailure } from './diagnostics.mjs';
import { extname } from 'node:path';
import { assert, hash, hexId, uuid } from './validation.mjs';
import { moduleType, assetType } from './artifact.mjs';
import { RUN_WORKER_FIRST, deployedCompatibilityFlags } from './render.mjs';
import { writeWithReadback } from './write-readback.mjs';
import { importDoor, importDoorValue, omittedPairingBindings } from './pairing-inputs.mjs';

export async function activeWorker(api, worker) {
  let settings;
  try { settings = await api.request(`/workers/scripts/${worker}/settings`); }
  catch (error) { if (error.status === 404) return null; throw error; }
  assert(Array.isArray(settings.bindings),'invalid-worker-settings');
  const result = await api.request(`/workers/scripts/${worker}/deployments`);
  assert(Array.isArray(result.deployments) && result.deployments.length > 0, 'invalid-deployments');
  const deployment = result.deployments[0];
  assert(uuid(deployment.id) && deployment.versions?.length === 1 && deployment.versions[0].percentage === 100 && uuid(deployment.versions[0].version_id), 'mixed-or-invalid-deployment');
  const versionId = deployment.versions[0].version_id;
  const version = await api.request(`/workers/scripts/${worker}/versions/${versionId}`);
  assert(version.id === versionId && typeof version.resources?.script?.etag === 'string' && version.resources.script.etag.length > 0, 'invalid-active-version');
  return {settings,versionId,deploymentId:deployment.id,etag:version.resources.script.etag,version};
}
/** Read authenticated runtime detection, never infer handlers from uploaded source text. */
export function verifyScheduledHandler(active, plan) {
  if (plan.crons.length) assert(Array.isArray(active?.version?.resources?.script?.handlers) && active.version.resources.script.handlers.includes('scheduled'), 'missing-scheduled-handler');
}
/** The build fingerprint a Worker's settings (or an upload's metadata) carry as a plain-text binding. */
export const deployedFingerprint = settings => settings?.bindings?.find(x => x.type === 'plain_text' && x.name === 'RER_DEPLOY_FINGERPRINT')?.text;
export async function durableNamespaces(api, plan, { requireAll = false } = {}) {
  if (!plan.durableObjects.length) return [];
  const rows = await api.list('/workers/durable_objects/namespaces');
  return plan.durableObjects.map(item => {
    const selected = rows.filter(x => x.script === plan.worker && x.class === item.className);
    assert(selected.length <= 1, 'ambiguous-durable-object');
    if (!selected.length) { assert(!requireAll,'missing-durable-object'); return {...item,id:null}; }
    const row = selected[0]; assert(hexId(row.id) && row.use_sqlite === (item.storage === 'sqlite'), 'incompatible-durable-object');
    return {...item,id:row.id};
  });
}
export function durableMigration(namespaces, current) {
  const missing = namespaces.filter(x => !x.id);
  if (!missing.length) return undefined;
  assert(missing.every(x => x.storage === 'sqlite'),'new-durable-objects-require-sqlite');
  const old = current?.settings.migration_tag ?? '';
  return {old_tag:old,new_tag:`rer-${hash({old,classes:missing.map(x => x.className)}).slice(0,24)}`,new_sqlite_classes:missing.map(x => x.className)};
}
const supplied = (item, env) => typeof env[item.environment] === 'string' && Boolean(env[item.environment].trim());
function writtenBinding(type, name, text) {
  if (name === importDoor) importDoorValue(text);
  return {type,name,text};
}
// What a deploy binds for one declared secret: the secret the Worker already holds, the supplied value,
// the declaration's default (written as the secret, so later deploys inherit it), an unset optional
// secret's public default, or nothing. The sign-in preflight reads MAIL_PROVIDER
// through this same rule (cli/production-mail.mjs), so it judges the value this deploy will bind.
export function secretBinding(item, env, held = []) {
  if (held.includes(item.binding)) return {type:'inherit',name:item.binding};
  if (supplied(item, env)) return writtenBinding('secret_text',item.binding,env[item.environment]);
  if (item.default !== undefined) return writtenBinding('secret_text',item.binding,item.default);
  if (item.optional && item.publicDefault !== undefined) return writtenBinding('plain_text',item.binding,item.publicDefault);
  return undefined;
}
export async function secretBindings(api, worker, plan, env, exists) {
  const present = exists ? await api.request(`/workers/scripts/${worker}/secrets`) : [];
  assert(Array.isArray(present) && present.every(x => typeof x.name === 'string' && x.type === 'secret_text'),'invalid-secret-list');
  const bindings = []; const names = present.map(x => x.name);
  // An optional secret neither held nor supplied stays unbound; the app treats it as not connected.
  const unset = plan.secrets.filter(item => item.optional && !names.includes(item.binding) && !supplied(item, env)).map(item => item.binding);
  // A required secret with a declared default is filled with it; one with none stops the deploy.
  const defaulted = plan.secrets.filter(item => item.default !== undefined && !names.includes(item.binding) && !supplied(item, env)).map(({binding,default:value}) => ({binding,value}));
  const missingSecrets = plan.secrets.filter(item => !item.optional && item.default === undefined && !names.includes(item.binding) && !supplied(item, env))
    .map(({binding,environment}) => ({binding,environment}));
  if (missingSecrets.length) {
    const error = new Error(`missing-secret-${missingSecrets[0].environment}`);
    error.missingSecrets = missingSecrets;
    throw error;
  }
  for (const item of plan.secrets) {
    const binding = secretBinding(item, env, names);
    if (binding) bindings.push(binding);
  }
  return {bindings,names,unset,defaulted,missing:plan.secrets.filter(x => !names.includes(x.binding) && !unset.includes(x.binding)).map(x => x.binding)};
}
export async function uploadAssets(api, worker, files, {label = 'assets'} = {}) {
  const manifest = {}; const byHash = new Map();
  for (const file of files) {
    const digest = hash(file.base64 + extname(file.path).slice(1)).slice(0,32);
    manifest[`/${file.path}`] = {hash:digest,size:Buffer.from(file.base64,'base64').length};
    byHash.set(digest,file);
  }
  const session = await api.request(`/workers/scripts/${worker}/assets-upload-session`,{method:'POST',body:{manifest},step:`creating ${label} upload session`})
    .catch(error => { throw nameAssetFailure(error,files.map(file => file.path)); });
  assert(typeof session.jwt === 'string' && session.jwt && Array.isArray(session.buckets),'invalid-asset-session');
  let completion = session.buckets.length ? null : session.jwt;
  const seen = new Set();
  for (const [index,bucket] of session.buckets.entries()) {
    assert(Array.isArray(bucket) && bucket.length,'invalid-asset-bucket');
    const data = new FormData();
    for (const key of bucket) {
      assert(byHash.has(key) && !seen.has(key),'invalid-asset-request'); seen.add(key);
      const file = byHash.get(key); data.set(key,new Blob([file.base64],{type:assetType(file.path)}),file.path.split('/').at(-1));
    }
    const uploaded = await api.request('/workers/assets/upload?base64=true',{method:'POST',body:data,assetToken:session.jwt,step:`uploading ${label}, batch ${index + 1} of ${session.buckets.length}`})
      .catch(error => { throw nameAssetFailure(error,bucket.map(key => byHash.get(key).path)); });
    if (uploaded.jwt) completion = uploaded.jwt;
  }
  assert(typeof completion === 'string' && completion,'incomplete-asset-upload');
  return completion;
}
export async function uploadWorker(api, options) {
  const data = await workerForm(api, options);
  return api.request(`/workers/scripts/${options.plan.worker}?bindings_inherit=strict`,{method:'PUT',body:data});
}

export async function workerForm(api, {plan,artifact,bindings,secrets,migration,fingerprint,explicitInheritance = false}) {
  const data = new FormData();
  const omitted = new Set(omittedPairingBindings(plan.vars, secrets.names));
  const sent = [...bindings,...secrets.bindings.filter(({name}) => !omitted.has(name))];
  // Explicit inheritance keeps unrelated secrets when a variable replaces a
  // held secret, or when a new pairing omits one of the previous trust bindings.
  const replacesSecret = sent.some(x => !['inherit','secret_text'].includes(x.type) && secrets.names.includes(x.name));
  const kept = explicitInheritance || replacesSecret || omitted.size
    ? {bindings:[...sent,...secrets.names.filter(name => !omitted.has(name) && !sent.some(x => x.name === name)).map(name => ({type:'inherit',name}))]}
    : {bindings:sent,keep_bindings:['secret_text']};
  const metadata = {main_module:artifact.main,compatibility_date:plan.compatibilityDate,compatibility_flags:deployedCompatibilityFlags(plan),...kept,annotations:{'workers/message':`rer-deploy:${fingerprint}`}};
  if (plan.limits !== undefined) metadata.limits = plan.limits;
  if (migration) metadata.migrations = migration;
  if (explicitInheritance && !artifact.assets.length) metadata.keep_assets = true;
  if (artifact.assets.length) { metadata.assets = {jwt:await uploadAssets(api,plan.worker,artifact.assets),config:{run_worker_first:RUN_WORKER_FIRST}}; }
  data.set('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}));
  for (const file of artifact.modules) data.set(file.path,new Blob([Buffer.from(file.base64,'base64')],{type:moduleType(file.path)}),file.path);
  return data;
}
/** The workers.dev origin, enabling it when allowed. With `workersDev: false` the route is kept
 * off (a Worker reached only through service bindings) and there is no origin. */
export async function workerOrigin(api, worker, { enable = false, workersDev = true, window, host = worker } = {}) {
  let origin = null;
  if (workersDev) {
    const result = await api.request('/workers/subdomain');
    assert(typeof result.subdomain === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(result.subdomain),'invalid-account-subdomain');
    host = `${worker}.${result.subdomain}.workers.dev`;
    origin = `https://${host}`;
  }
  const path = `/workers/scripts/${worker}/subdomain`;
  const read = async client => {
    const state = await client.request(path);
    assert(typeof state.enabled === 'boolean','invalid-worker-subdomain');
    return state;
  };
  if ((await read(api)).enabled !== workersDev) {
    assert(enable,workersDev ? 'worker-subdomain-disabled' : 'worker-subdomain-enabled');
    await writeWithReadback(api,path,{method:'POST',step:'route',body:{enabled:workersDev,previews_enabled:false}}, {
      target:host,window,async read(client) {
        const state = await read(client);
        return state.enabled === workersDev && (state.previews_enabled === undefined || state.previews_enabled === false);
      },
    });
  }
  return origin;
}
