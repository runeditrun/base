import { recordDeployFailure } from './diagnostics.mjs';
import { definiteProviderRefusal } from './provider.mjs';
import { bindingsFor, deployedCompatibilityFlags, publicBindings, verifyWorkerBindings } from './render.mjs';
import { deleteWorker, stillShown } from './teardown.mjs';
import { uploadedWorker } from './uploaded-worker.mjs';
import { activeWorker, secretBindings, uploadWorker, workerOrigin } from './worker.mjs';
import { moduleType } from './artifact.mjs';
import { assert, resourceName } from './validation.mjs';

/* A companion public Worker (deploy.json `publicWorker`): a second workers.dev host for a product that serves two hostnames
 * from one build, such as a public page beside the operator app. It runs the app's artifact with the app's storage and the
 * app's Durable Object namespaces (script_name), without the app's schedules, queue consumers or migrations, and without the
 * owner's setup token: only the app Worker takes the owner bootstrap. The app Worker binds it as a service. */

const segment = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const settingName = name => typeof name === 'string' && /^[A-Z][A-Z0-9_]*$/.test(name);
const keys = ['appHostSetting','hostSetting','serviceBinding','suffix'];
const refuse = (code, name) => Object.assign(new Error(code), {resource:`worker:${name}`});
const identity = live => ({versionId:live.versionId,deploymentId:live.deploymentId,etag:live.etag});
const same = (live, provider) => Boolean(live && provider) && live.versionId === provider.versionId && live.deploymentId === provider.deploymentId && live.etag === provider.etag;
export const BOOTSTRAP_MESSAGE = 'rer-deploy:public-worker-bootstrap';

/** `names`: every binding the declaration itself makes (owner-schema's bindingNames). rer sets the three names.
 * A declared Turnstile widget is bound to the app Worker's host only, so it cannot serve the companion's. */
export function validatePublicWorker(declaration, names) {
  const declared = declaration.publicWorker;
  if (declared === undefined) return;
  assert(declared !== null && typeof declared === 'object' && !Array.isArray(declared) && Object.keys(declared).sort().join() === keys.join()
    && typeof declared.suffix === 'string' && segment.test(declared.suffix), 'invalid-public-worker');
  const set = [declared.hostSetting, declared.appHostSetting, declared.serviceBinding];
  assert(set.every(settingName) && new Set(set).size === set.length && declaration.workersDev !== false && declaration.turnstile === undefined, 'invalid-public-worker');
  for (const name of set) assert(!names.has(name) && !Object.hasOwn(declaration.vars ?? {}, name) && !declaration.publicSettings?.includes(name)
    && declaration.originVar !== name && declaration.publicOriginSetting !== name, 'invalid-public-worker');
}

/** `lamp-production` with suffix `page` is `lamp-page-production`. */
export function publicWorkerName(worker, environment, suffix) {
  assert(typeof worker === 'string' && worker.endsWith(`-${environment}`) && segment.test(suffix), 'invalid-public-worker');
  const name = `${worker.slice(0, -environment.length)}${suffix}-${environment}`;
  assert(resourceName(name), 'owner-name-too-long');
  return name;
}

/** The plan's companion, and the host variables both Workers get: hostnames on the app's own workers.dev origin. */
export function publicWorkerPlan(target, declaration) {
  const {suffix, hostSetting, appHostSetting, serviceBinding} = declaration.publicWorker;
  const worker = publicWorkerName(target.worker, target.environment, suffix);
  let appHost;
  try { appHost = new URL(target.origin).hostname; } catch { throw new Error('invalid-public-worker-origin'); }
  assert(appHost.startsWith(`${target.worker}.`), 'invalid-public-worker-origin');
  return {publicWorker:{worker,hostSetting,appHostSetting,serviceBinding}, vars:{[hostSetting]:worker + appHost.slice(target.worker.length),[appHostSetting]:appHost}};
}

/** Ownership: absent and never confirmed created, or the deployment this record holds. A lost upload answer is adopted
 * only when the live version carries the annotation recorded just before that upload. */
export async function checkPublicWorker(api, name, state, save, {removing = false} = {}) {
  const recorded = state.owned.publicWorker;
  if (recorded && recorded.name !== name) throw Object.assign(new Error(`This installation's page Worker is ${recorded.name}, not ${name}. Remove the installation (rer deploy --remove --yes) before changing deploy.json publicWorker.suffix.`), {resource:`worker:${recorded.name}`});
  const live = await activeWorker(api, name);
  if (!live) {
    // Removal wants it gone: one already absent (deleted by hand, or a removal that stopped after its DELETE) leaves the record.
    if (recorded?.status === 'created' && !removing) throw refuse('owned-resource-missing', 'worker', name);
    return null;
  }
  if (!recorded) throw refuse('resource-name-collision', 'worker', name);
  if (same(live, recorded.provider)) return live;
  if (recorded.pending && live.version?.annotations?.['workers/message'] === recorded.pending) {
    const {pending, ...prior} = recorded;
    await saveIdentity(state, save, {...prior, status:'created', provider:identity(live)});
    return live;
  }
  throw Object.assign(refuse('owned-resource-replaced', 'worker', name), {observed:{versionId:live.versionId, expected:recorded.provider?.versionId}});
}

// Record the intent before a PUT, so a lost answer can be recognized; a definite refusal created nothing.
async function sent(state, save, name, message, put) {
  const prior = state.owned.publicWorker;
  state.owned.publicWorker = {...(prior ?? {name, status:'pending'}), pending:message};
  await save();
  try { return await put(); }
  catch (error) {
    if (definiteProviderRefusal(error)) {
      if (prior) state.owned.publicWorker = prior; else delete state.owned.publicWorker;
      await save();
    }
    throw error;
  }
}

// Keep the durable intent authoritative until the identity has been renamed into place.
async function saveIdentity(state, save, publicWorker) {
  try { await save({...state, owned:{...state.owned, publicWorker}}); }
  catch (error) {
    error.unverifiedPublicWorker = true;
    throw recordDeployFailure(error,{step:'save public Worker receipt'});
  }
  state.owned.publicWorker = publicWorker;
}

async function confirmed(api, state, save, name, upload, previous, fingerprint, window) {
  const live = await uploadedWorker({api, worker:name, upload, previous, fingerprint, window:window.begin()});
  await saveIdentity(state, save, {name, status:'created', provider:identity(live), fingerprint});
  return live;
}

/** First install: the app Worker can bind only an existing Worker, and the page Worker's Durable Object bindings need the
 * app's namespaces. So the page Worker's modules go up first, with no bindings, before the app's upload. */
export async function bootstrapPublicWorker({api, plan, artifact, state, save, window}) {
  const name = plan.publicWorker.worker;
  const data = new FormData();
  const metadata = {main_module:artifact.main, compatibility_date:plan.compatibilityDate, compatibility_flags:deployedCompatibilityFlags(plan),
    bindings:[{type:'plain_text', name:'RER_DEPLOY_FINGERPRINT', text:BOOTSTRAP_MESSAGE}], annotations:{'workers/message':BOOTSTRAP_MESSAGE}};
  if (plan.limits !== undefined) metadata.limits = plan.limits;
  data.set('metadata', new Blob([JSON.stringify(metadata)], {type:'application/json'}));
  for (const file of artifact.modules) data.set(file.path, new Blob([Buffer.from(file.base64, 'base64')], {type:moduleType(file.path)}), file.path);
  const upload = await sent(state, save, name, BOOTSTRAP_MESSAGE, () => api.request(`/workers/scripts/${name}?bindings_inherit=strict`, {method:'PUT', body:data}));
  return confirmed(api, state, save, name, upload, null, BOOTSTRAP_MESSAGE, window);
}

/** After the app's deploy: the page Worker with the app's bindings (from its receipt), Durable Objects on the app's
 * script, and every declared secret but the setup token. Unchanged when it already runs this build with these bindings. */
export async function deployPublicWorker({api, plan, artifact, receipt, env, state, save, live, ownerTokenField, window, onProgress}) {
  const {worker:name, serviceBinding} = plan.publicWorker;
  const services = (plan.services ?? []).filter(item => item.binding !== serviceBinding);
  const page = {...plan, worker:name, crons:[], secrets:plan.secrets.filter(item => item.binding !== ownerTokenField), ...(services.length ? {services} : {services:undefined})};
  const bindings = bindingsFor(receipt.config, receipt.resources, page)
    .map(binding => binding.type === 'durable_object_namespace' ? {...binding, script_name:plan.worker} : binding);
  const secrets = await secretBindings(api, name, page, env, true);
  const expected = [...bindings, ...publicBindings(secrets)];
  const recorded = state.owned.publicWorker;
  if (recorded.fingerprint === receipt.fingerprint && same(live, recorded.provider) && !secrets.missing.length) {
    verifyWorkerBindings(live, expected);
    return {worker:name, origin:await workerOrigin(api, name, {window:window.begin()}), provider:identity(live), changed:false};
  }
  onProgress?.(`Publishing the public Worker ${name}`);
  const upload = await sent(state, save, name, `rer-deploy:${receipt.fingerprint}`, () => uploadWorker(api, {plan:page, artifact, bindings, secrets, fingerprint:receipt.fingerprint}));
  const published = await confirmed(api, state, save, name, upload, live, receipt.fingerprint, window);
  verifyWorkerBindings(published, expected);
  const origin = await workerOrigin(api, name, {enable:true, window:window.begin()});
  return {worker:name, origin, provider:identity(published), changed:true};
}

/** Removal: the recorded page Worker goes first, while it is still the one this record holds. */
export async function removePublicWorker({api, state, save, live, signal, clock, sleep}) {
  const {name} = state.owned.publicWorker;
  if (live) {
    // A retried DELETE whose first answer was lost finds no Worker: stop there, and let the readback decide.
    const checkIdentity = async () => assert(same(await activeWorker(api, name), state.owned.publicWorker.provider), 'owned-resource-replaced');
    try { await deleteWorker({api, worker:name, signal, clock, sleep, checkIdentity}); }
    catch (error) { if (await activeWorker(api, name) !== null) throw error; }
  }
  if (await stillShown(async () => await activeWorker(api, name) !== null, {clock, sleep, signal})) throw refuse('remove-incomplete', 'worker', name);
  delete state.owned.publicWorker;
  if (state.receipt) delete state.receipt.publicWorker;
  await save();
  return live ? `worker:${name}` : undefined;
}

/** A secret change reaches only the app Worker, so it refuses a secret the page Worker holds, rather than leave the two
 * Workers on different values. The setup token, which the page Worker never holds, is still retired after the claim. */
export async function checkPublicWorkerSecretChange(api, name, bindings) {
  const held = await api.request(`/workers/scripts/${name}/secrets`).catch(error => { if (error.status === 404) return []; throw error; });
  assert(Array.isArray(held), 'invalid-secret-list');
  const shared = bindings.filter(binding => held.some(row => row?.name === binding));
  if (shared.length) throw new Error(`The page Worker ${name} also holds ${shared.join(', ')}, and rer changes a secret on the app Worker only, so the two Workers would disagree. Nothing was changed.`);
}
