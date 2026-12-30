import { publicBindings } from './render.mjs';
import { inheritedLink, inheritsSecrets, keepWayBack, servingHistory } from './put-back-settings.mjs';
import { provisionInstallerKey } from './installer-key.mjs';
import { recordChangedDoor, readImportDoor, verifyImportDoor } from './import-door-receipt.mjs';
import { recordSwitchedSettings } from './switchable-setting.mjs';
import { domainMailConfig, confirmedPendingMail, uncertainMail } from './pending-domain-mail.mjs';
import { firstClaimIntent, heldFirstClaim, renewedFirstClaim, unidentifiedFirst } from './first-owner-claim.mjs';
import { checkOwnerRecipient } from './owner-recipient.mjs';
import { checkDomainMailReplacement, choosesMailProvider, mailSetting } from './domain-mail-input.mjs';
import { pause } from './cancellation.mjs';
import { validateOwnerFields, validateOwnerVariables } from './owner-schema.mjs';
import { shared } from '../../cli/shared.mjs';
import { readinessWindow } from './readiness-window.mjs';
import { landedUpload, uploadedWorker, uploadVersionId, versionNotYetReadable } from './uploaded-worker.mjs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { assert, hash, hexId, identifier, resourceName, uuid, validatePlan } from './validation.mjs';
import { definiteProviderRefusal } from './provider.mjs';
import { recordDeployFailure } from './diagnostics.mjs';
import { providerListShape } from './pagination.mjs';
import { regularBytes } from './artifact.mjs';
import { resourceKinds, findResource } from './resources.mjs';
import { bucketsToDeploy, deployedBuckets, r2NotEnabled } from './optional-buckets.mjs';
import { activeWorker, deployedFingerprint } from './worker.mjs';
import { requiredAccountName } from './account-name.mjs';
import { validateDatabaseMigrations } from './migrations.mjs';
import { deploy } from './deploy.mjs';
import { verifyHealth } from './health.mjs';
import { newAddress } from './health-request.mjs';
import { validSecretNames, secretNames, pendingSecretNames } from './owner-secret-names.mjs';
import { keepsOtherBindings, keepsMailGrant, copyMessage, undeployedCopy, sameScript, settingsDrift } from './owner-secret-copy.mjs';
import { publicOrigin } from './public-origin.mjs';
import { importDoor, importDoorSource, ownerPairingInputs, ownerPairingSettings, pairedBindings, pairingAddress, pairingTrustSource, validateImportDoorDefaults } from './pairing-inputs.mjs';
import { retainPairing } from './retained-pairing.mjs';
import { pairingProof, plannedProof, proofInput, proofMark, recordProof, validProofMark } from './pairing-proof.mjs';
import { BUSINESS_ACCESS, BUSINESS_ASK, changedAccess } from '../business-access/setting.mjs';
import { deletedTrust, forgetPairing, redeployedNote, redeployedVersion, settingsAdoptionNote, settingsSuccessor, unpairedNote, unpairedWorker, unpairingNote, wentBack } from './owner-settings.mjs';
import { freePlanNotice, limitsForAccount } from './worker-limits.mjs';
import { declaredAt } from './plan-refusal.mjs';
import { unconfirmedImportDoor, uploadedDoor } from './import-door-setting.mjs';
import { bootstrapPublicWorker, checkPublicWorker, deployPublicWorker, publicWorkerPlan } from './public-worker.mjs';

/* Owner-account mode: the owner's own Cloudflare account, token and account id.
 * Names are derived from the project id and the owner's environment. A local
 * state file records what this kit created; a same-named resource it did not
 * create is refused, never adopted. */

const segment = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const STATE_KIND = 'rer-deploy-owner-state';
export const KINDS = ['d1','r2','kv','queues'];
export function refuse(code, kind, name) { const error = new Error(code); error.resource = `${kind}:${name}`; return error; }

export { ownerPlatforms } from './owner-schema.mjs';

export function ownerWorkerName(project, environment) {
  assert(typeof project === 'string' && /^(?:[a-z0-9][a-z0-9-]*\/)?[a-z0-9-]+$/.test(project) && segment.test(project.split('/').at(-1)), 'invalid-owner-project');
  assert(typeof environment === 'string' && environment.length <= 32 && segment.test(environment), 'invalid-owner-environment');
  const worker = `${project.split('/').at(-1)}-${environment}`;
  assert(resourceName(worker), 'owner-name-too-long');
  return worker;
}
/** `JOBS_DEAD` on Worker `penny-production` is named `penny-production-jobs-dead`. */
export function ownerResourceName(worker, binding) {
  assert(identifier(binding), 'duplicate-or-invalid-binding');
  const slug = binding.toLowerCase().replaceAll('_','-');
  assert(segment.test(slug), 'invalid-owner-binding');
  assert(resourceName(`${worker}-${slug}`), 'owner-name-too-long');
  return `${worker}-${slug}`;
}
/* A 401 or 403 on a known path gets a scope hint. Only fixed Workers operations
 * and phases travel with the hint so a renderer need not inspect the request.
 * Cloudflare also answers 403 to a new Worker once the account is at its Worker
 * limit (10037), to every R2 call while the account has R2 switched off (10042), and names a used-up free limit of Queues (10253):
 * the token is fine, so its own code and message stand. So does a reason the Business gives: the token is its own, and no permission is missing. */
const accountRefusal = error => r2NotEnabled(error) || error.providerRefusal?.errors?.some(item => [10037, 10253].includes(item.code)) === true;
const SCOPES = [[/^\/d1\//,'d1'],[/^\/r2\//,'r2'],[/^\/storage\/kv\//,'kv'],[/^\/queues(?:[/?]|$)/,'queues'],[/^\/workers\//,'workers']];
const WORKERS_OPERATIONS = [
  ['GET', /^\/workers\/scripts\/[^/?]+\/secrets$/, 'secret-list', 'secret-bindings'],
  ['POST', /^\/workers\/scripts\/[^/?]+\/assets-upload-session$/, 'asset-session', 'worker-publishing'],
];
export function withScopeHints(api) {
  if (api.scopeHints) return api;
  const hint = (path, method, error) => {
    const scope = (error.status === 401 || error.status === 403) && !error.businessRefusal && !accountRefusal(error) && SCOPES.find(([pattern]) => pattern.test(path));
    if (scope) {
      error.message = `token-scope-missing-${scope[1]}`;
      if (scope[1] === 'workers') {
        const match = WORKERS_OPERATIONS.find(([verb, pattern]) => verb === method && pattern.test(path));
        if (match) error.workersScope = {operation:match[2],phase:match[3]};
      }
    }
    throw error;
  };
  const guard = method => async (path, ...rest) => {
    try { return await api[method](path, ...rest); }
    catch (error) { return hint(path, method === 'list' ? 'GET' : rest[0]?.method ?? 'GET', error); }
  };
  return {...api, scopeHints:true, request:guard('request'), envelope:guard('envelope'), list:guard('list')};
}
/** Right after a create, an account listing can disagree with its own page counts
 * (D1's total_count lagged its rows by about 7 seconds, measured 13 October 2026) or
 * not show the new resource yet. Owner mode discards a partial snapshot and lists
 * again from the start for up to `windowMs`; a partial listing is never accepted. */
export const LIST_WINDOW_MS = 120000;
const settleable = error => ['provider-partial-list','provider-pagination-changed'].includes(error.message);
/** Owner mode replays a list read, and a GET of a path the provider reads as a list (a Worker's
 * deployments or versions), until a complete snapshot arrives or the window closes. */
export function withSettledLists(api, {windowMs = LIST_WINDOW_MS, clock = () => performance.now(), sleep, signal} = {}) {
  if (api.settledLists) return api;
  const settled = read => async (...args) => {
    const start = clock();
    for (let delay = 500; ; delay = Math.min(delay * 2, 4000)) {
      signal?.throwIfAborted();
      try { return await read(...args); }
      catch (error) {
        if (!settleable(error) || clock() - start + delay > windowMs) throw error;
        await pause(delay,signal,sleep);
      }
    }
  };
  const list = settled((...args) => api.list(...args));
  const readRequest = settled((path, options) => api.request(path, options));
  const request = (path, options = {}) => (!options.method || options.method === 'GET') && providerListShape(path) ? readRequest(path, options) : api.request(path, options);
  return {...api, settledLists:true, unsettled:api, list, request};
}
/** Waits until the account's listing shows a resource this run just created, so no later
 * read mistakes it for a missing or replaced one. One that never appears is named. */
async function listedAfterCreate(api, kind, item, entry, {windowMs = LIST_WINDOW_MS, clock = () => performance.now(), sleep, signal} = {}) {
  const start = clock();
  for (let delay = 500; ; delay = Math.min(delay * 2, 4000)) {
    signal?.throwIfAborted();
    try {
      const row = findResource(await resourceKinds[kind].list(api.unsettled ?? api),kind,item.name);
      if (row) {
        if (kind === 'd1') checkResourceIdentity(kind,item.name,row,entry);
        return;
      }
    }
    catch (error) { if (!settleable(error)) throw error; }
    if (clock() - start + delay > windowMs) throw refuse('resource-not-listed',kind,item.name);
    await pause(delay,signal,sleep);
  }
}
/** Reads the account's workers.dev subdomain; no other provider request. */
async function workerOrigin(provider, worker) {
  return `https://${worker}.${await requiredAccountName(withScopeHints(provider))}.workers.dev`;
}
export async function ownerTarget(api, {project, environment, statePath}) {
  const target = await ownerStateTarget(api,{project,environment,statePath});
  return {...target,origin:target.origin ?? await workerOrigin(api,target.worker)};
}

/** Native uploaders record their resolved Worker name. Follow it only within the
 * caller's account, project and environment. An absent record keeps the original
 * derived name; partial records remain usable for recovery and removal. */
export async function ownerStateTarget(api, {project, environment, statePath, offline = false}) {
  const worker = ownerWorkerName(project, environment);
  const target = {accountId:api.accountId,project,environment,worker};
  if (statePath === undefined) return target;
  let recorded;
  try { recorded = JSON.parse(await regularBytes(statePath, 4 * 1024 * 1024)); }
  catch (error) { if (error.code === 'ENOENT') return target; throw new Error('invalid-owner-state'); }
  assert(resourceName(recorded?.worker), 'invalid-owner-state');
  if (offline && !target.accountId) {
    assert(hexId(recorded.accountId), 'invalid-owner-state');
    target.accountId = recorded.accountId;
  }
  const selected = {...target,worker:recorded.worker};
  let state;
  try { state = await readOwnerState(statePath,selected); }
  catch (error) {
    if (error.message === 'owner-state-target-mismatch') error.ownerTargetMismatch.requestedWorker = worker;
    throw error;
  }
  return {...selected,...(state.receipt?.origin ? {origin:state.receipt.origin} : {})};
}

/** Signin requires a completed record and never discovers a sibling Worker. */
export async function recordedOwnerTarget(api, options) {
  const target = await ownerStateTarget(api,options);
  const {statePath} = options;
  const state = await readOwnerState(statePath,target);
  assert(state.receipt, 'missing-owner-receipt');
  return {...target,origin:state.receipt.origin ?? await workerOrigin(api,target.worker)};
}

/* RER_DEV_KEY opens local dev identity and RER_DEMO turns on demo mode (mocked
 * third-party effects, throwaway data); they and every key a seed adapter declares local-only
 * never become a deployed binding, secret or secret source. */
export const LOCAL_ONLY_KEYS = Object.freeze(['RER_DEV_KEY', 'RER_DEMO', 'RER_MODELS_KEY', 'RER_MODELS_SERVICE', '.rer/local/models.json']);
export function localOnlyBinding(declaration, localOnlyKeys = []) {
  const refused = new Set([...LOCAL_ONLY_KEYS, ...localOnlyKeys]);
  const names = [...(Array.isArray(declaration?.send_email) ? declaration.send_email.map(item => item?.name) : []), ...Object.keys(declaration?.vars ?? {}), declaration?.originVar, declaration?.publicOriginSetting, ...(Array.isArray(declaration?.secrets) ? declaration.secrets.flatMap(item => [item?.binding, item?.environment]) : [])];
  return names.find(name => refused.has(name)) ?? null;
}
// Bindings derive the same resource names before dispatch and during upload.
export function ownerResources(target, declaration, migrations = []) {
  const name = binding => ownerResourceName(target.worker, binding);
  const d1 = declaration.d1 ?? [];
  // A ledgered migration belongs to a ledger its database declares; the build never chooses a table.
  assert(migrations.every(migration => d1.some(item => item.binding === migration.binding
    && (migration.ledger === undefined || (item.ownerMigrations ?? []).some(entry => entry.ledger === migration.ledger)))), 'undeclared-migration-binding');
  const queues = declaration.queues ?? [];
  for (const item of queues) assert(item.deadLetterQueue === undefined || queues.some(other => other.binding === item.deadLetterQueue), 'invalid-dead-letter-queue');
  const kv = (declaration.kv ?? []).map(({binding}) => ({binding,name:name(binding)}));
  // A service binding names another project; its Worker name derives from the same environment.
  const services = (declaration.services ?? []).map(({binding,project,entrypoint,allowedHosts,grant}) => ({binding,service:ownerWorkerName(project,target.environment),
    ...(grant === undefined ? {} : {grant}),...(entrypoint === undefined ? {} : {entrypoint}),...(allowedHosts === undefined ? {} : {props:{allowedHosts}})}));
  return {worker:target.worker, crons:[...(declaration.crons ?? [])],
    d1:d1.map(({binding,ownerMigrations = []}) => {
      const own = (ledger => migrations.filter(x => x.binding === binding && x.ledger === ledger).map(({binding:_,ledger:__,...rest}) => rest));
      // Owner ledgers that hold files follow the core list, in declared order; a database without them plans as before.
      const owners = ownerMigrations.map(({ledger}) => ({ledger,migrations:own(ledger)})).filter(group => group.migrations.length);
      return {binding,name:name(binding),migrations:own(undefined),...(owners.length ? {ownerMigrations:owners} : {})};
    }),
    r2:(declaration.r2 ?? []).map(item => ({...item,name:name(item.binding)})),
    ...(kv.length ? {kv} : {}),
    queues:queues.map(item => ({...item,name:name(item.binding),...(item.deadLetterQueue === undefined ? {} : {deadLetterQueue:name(item.deadLetterQueue)})})),
    durableObjects:(declaration.durableObjects ?? []).map(item => ({...item})),
    ...(services.length ? {services} : {})};
}

/** A seed declares bindings, never names. Migrations come from the packaged artifact. */
/** `declarationPath` and `listedSecrets` (the secret bindings the file lists) let a refusal name where an entry is declared. */
export function ownerPlan(target, declaration, artifact, { localOnlyKeys = [], env = {}, publicDefaults = {}, declarationPath, listedSecrets, retiredSecrets = [] } = {}) {
  const bindings = validateOwnerFields(declaration);
  try { validateOwnerVariables(declaration, bindings, publicDefaults); }
  catch (error) { throw declaredAt(error, declaration, {path:declarationPath, listed:listedSecrets}); }
  const local = localOnlyBinding(declaration, localOnlyKeys);
  if (local) throw refuse('local-only-binding', 'binding', local);
  assert(declaration.project === undefined || declaration.project === target.project, 'owner-project-mismatch');
  // The pairing's proof secret goes with the pairing, never with a tool's own declared secrets (pairing-proof.mjs).
  const declared = (declaration.secrets ?? []).filter(item => !retiredSecrets.includes(item.binding) && item.binding !== pairingProof);
  if (Object.hasOwn(publicDefaults,importDoor)) validateImportDoorDefaults(declared, publicDefaults);
  const pairing = ownerPairingInputs(env, declared);
  const vars = {...(declaration.vars ?? {}), ...pairing.vars};
  for (const name of Object.keys(publicDefaults)) if (!Object.hasOwn(pairing.vars,name) && declared.some(item => item.binding === name)) delete vars[name];
  const origin = publicOrigin(declaration, env);
  if (declaration.originVar !== undefined) {
    assert(!Object.hasOwn(pairing.vars,declaration.originVar), 'invalid-owner-origin-variable');
    vars[declaration.originVar] = origin ?? target.origin;
  }
  // A companion public Worker: both Workers learn both hosts, and the app binds the companion as a service.
  const page = declaration.publicWorker === undefined ? undefined : publicWorkerPlan(target, declaration);
  if (page) Object.assign(vars, page.vars);
  const resources = ownerResources(target, declaration, artifact.migrations);
  try { return Object.defineProperties(validatePlan({version:1,compatibilityDate:declaration.compatibilityDate,compatibilityFlags:declaration.compatibilityFlags ?? [],
    ...(artifact.limits === undefined ? {} : {limits:artifact.limits}),
    ...resources,
    ...(page ? {services:[...(resources.services ?? []), {binding:page.publicWorker.serviceBinding, service:page.publicWorker.worker}], publicWorker:page.publicWorker} : {}),
    ...(declaration.installerJob === undefined ? {} : {installerJob:declaration.installerJob}),
    // verifyStandIn is only `rer verify`'s hosted-check value: never planned, sent or stored.
    // An optional secret (`"optional": true`, an integration's credential) may stay unset: it is bound only once supplied.
    // A required secret's `default` (a public neutral value, such as "[]") is written when the Worker holds none and none is supplied.
    secrets:declared.filter(({binding}) => !ownerPairingSettings.includes(binding) || !Object.hasOwn(vars,binding))
      .map(({verifyStandIn,...item}) => Object.hasOwn(publicDefaults,item.binding) ? {...item,publicDefault:publicDefaults[item.binding]} : item),
    vars,
    ...(declaration.send_email === undefined ? {} : {send_email:declaration.send_email}),
    // Only declarations using these add the keys, so earlier plans and fingerprints are unchanged.
    ...(declaration.workersDev === false ? {workersDev:false} : {})}), {[importDoorSource]:{value:pairing.doorSource}, [pairingTrustSource]:{value:pairing.trustSource},
    [pairingAddress]:{value:declaration.originVar && vars[declaration.originVar]}}); }
  catch (error) { throw declaredAt(error, declaration, {path:declarationPath, listed:listedSecrets}); }
}
function assertOwnerNames(target, plan) {
  assert(plan.worker === target.worker, 'owner-plan-name-mismatch');
  for (const kind of KINDS) for (const item of resourceKinds[kind].items(plan)) assert(item.name === ownerResourceName(target.worker,item.binding), 'owner-plan-name-mismatch');
}

function emptyState(target) {
  return {version:1,kind:STATE_KIND,accountId:target.accountId,project:target.project,environment:target.environment,worker:target.worker,
    owned:{worker:null,d1:{},r2:{},kv:{},queues:{}},receipt:null};
}
export async function readOwnerState(path, target) {
  let bytes;
  try { bytes = await regularBytes(path, 4 * 1024 * 1024); }
  catch (error) { if (error.code === 'ENOENT') return emptyState(target); throw error; }
  let state; try { state = JSON.parse(bytes); } catch { throw new Error('invalid-owner-state'); }
  assert(state?.version === 1 && state.kind === STATE_KIND && state.owned && typeof state.owned === 'object'
    && (state.owned.worker === null || ['pending','created'].includes(state.owned.worker?.status))
    && KINDS.every(kind => state.owned[kind] && typeof state.owned[kind] === 'object' && Object.values(state.owned[kind]).every(entry => ['pending','created'].includes(entry?.status))), 'invalid-owner-state');
  assert(state.pendingUpload === undefined || typeof state.pendingUpload?.fingerprint === 'string' && [undefined,null,'on','off'].includes(state.pendingUpload.importDoor), 'invalid-owner-state');
  const putBack = state.pendingPutBack;
  assert(putBack === undefined || uuid(putBack?.versionId) && typeof putBack.activating === 'boolean'
    && Array.isArray(putBack.consumers) && putBack.consumers.every(item => hexId(item?.queueId)
      && (item.consumerId === null || hexId(item.consumerId))), 'invalid-owner-state');
  // Declared secrets rer removed on purpose (the spent setup token): later plans omit them.
  // A change recorded by an older rer names one `binding`.
  if (typeof state.pendingSecret?.binding === 'string' && state.pendingSecret.bindings === undefined) { const {binding, ...rest} = state.pendingSecret; state.pendingSecret = {...rest, bindings:[binding]}; }
  const pending = state.pendingSecret;
  assert(pending === undefined || Array.isArray(pending?.bindings) && pending.bindings.length > 0 && validSecretNames(pending.bindings) && typeof pending.present === 'boolean'
    && (pending.versionId === undefined || uuid(pending.versionId))
    && (pending.repeatVersionId === undefined || uuid(pending.repeatVersionId))
    && (pending.copy === undefined || /^[0-9a-f]{32}$/.test(pending.copy))
    && (pending.names === undefined || validSecretNames(pending.names) && !pending.names.some(name => pending.bindings.includes(name)))
    && (pending.locks === undefined || pending.locks === true && pending.vars !== undefined && pending.bindings.includes(BUSINESS_ACCESS))
    && (pending.ownerProof === undefined || pending.vars !== undefined && pending.bindings.includes(pairingProof) && validProofMark(pending.ownerProof))
    && (pending.vars === undefined || pending.present === true && pending.copy !== undefined && plainChange(pending.vars, plainNames(pending))), 'invalid-owner-state');
  assert([undefined,null].includes(state.pendingUpload?.ownerProof) || validProofMark(state.pendingUpload.ownerProof), 'invalid-owner-state');
  assert(state.ownerProof === undefined || validProofMark(state.ownerProof), 'invalid-owner-state');
  assert(state.mailOff === undefined || typeof state.mailOff === 'boolean', 'invalid-owner-state');
  // When a health check first passed at this installation's address.
  assert(state.addressAnsweredAt === undefined || Number.isFinite(Date.parse(state.addressAnsweredAt)), 'invalid-owner-state');
  assert(pending?.mailOff === undefined || typeof pending.mailOff === 'boolean', 'invalid-owner-state');
  assert(state.ownerClaim === undefined || ['claimed','kept'].includes(state.ownerClaim?.outcome), 'invalid-owner-state');
  assert(state.unpaired === undefined || state.unpaired === true, 'invalid-owner-state');
  // An unfinished change that shuts the Business out (business-access.mjs): since when it may only ask.
  assert(state.endsBusinessAccess === undefined || Number.isSafeInteger(state.endsBusinessAccess), 'invalid-owner-state');
  assert(state.retiredSecrets === undefined || Array.isArray(state.retiredSecrets) && state.retiredSecrets.every(identifier), 'invalid-owner-state');
  assert(state.owned.publicWorker === undefined || resourceName(state.owned.publicWorker?.name) && ['pending','created'].includes(state.owned.publicWorker.status), 'invalid-owner-state');
  if (state.accountId !== target.accountId || state.project !== target.project || state.environment !== target.environment || state.worker !== target.worker) {
    const error = new Error('owner-state-target-mismatch');
    error.ownerTargetMismatch = {recordedWorker:state.worker,requestedWorker:target.worker};
    throw error;
  }
  return state;
}
export async function writeOwnerState(path, state) {
  await mkdir(dirname(path),{recursive:true,mode:0o700});
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary,JSON.stringify(state,null,2)+'\n',{flag:'wx',mode:0o600});
  await rename(temporary,path);
}
export const resourceId = (kind, row) => ({d1:row.uuid,r2:row.creation_date,kv:row.id,queues:row.queue_id})[kind];

export function checkResourceIdentity(kind, name, row, entry) {
  if (row) {
    if (!entry) throw refuse('resource-name-collision',kind,name);
    if (entry.status !== 'created') throw refuse('uncertain-resource-create',kind,name);
    // A state file from before bucket identities were recorded has no id to compare.
    if ((kind !== 'r2' || entry.id !== undefined) && entry.id !== resourceId(kind,row)) throw refuse('owned-resource-replaced',kind,name);
  } else if (entry?.status === 'created') throw refuse('owned-resource-missing',kind,name);
}

function checkOwnedDatabases(state, resources) {
  for (const {name,id} of resources.d1) checkResourceIdentity('d1',name,{uuid:id},state.owned.d1[name]);
}

/** Read-only: every declared name is either created by this kit or absent. */
async function ownedResourcesToCreate(api, plan, state) {
  const create = [];
  for (const kind of KINDS) {
    const items = resourceKinds[kind].items(plan);
    if (!items.length) continue;
    const rows = await resourceKinds[kind].list(api);
    for (const item of items) {
      const row = findResource(rows,kind,item.name);
      const entry = state.owned[kind][item.name];
      checkResourceIdentity(kind,item.name,row,entry);
      if (!row) create.push({kind,item});
    }
  }
  return create;
}
/** Re-read every saved resource, including resources omitted from a later plan. */
async function checkSavedResourceIdentities(api, state) {
  for (const kind of KINDS) {
    const entries = Object.entries(state.owned[kind]);
    if (!entries.length) continue;
    const rows = await resourceKinds[kind].list(api);
    for (const [name,entry] of entries) checkResourceIdentity(kind,name,findResource(rows,kind,name),entry);
  }
}
/** Read-only: a bound service Worker must already exist in the account; deploy it first. */
async function checkServiceWorkers(api, plan) {
  // The companion public Worker is this deploy's own: it is checked as owned, and made before the app's first upload.
  for (const {service} of plan.services ?? []) if (service !== plan.publicWorker?.worker && await workerSettings(api, service) === null) throw refuse('service-worker-missing','service',service);
}
export async function workerSettings(api, worker) {
  try { return await api.request(`/workers/scripts/${worker}/settings`); }
  catch (error) { if (error.status === 404) return null; throw error; }
}
/** Record a secret change's outcome on the receipt: the Worker version it made, and whether
 * its secrets are now retired (a removed declared secret stays out of later plans).
 * `renewedClaim`: the change is a corroborated setup-token renewal (renewedFirstClaim), so the
 * first-claim proof moves with it. Any other change leaves the proof on its own version. */
// A plain change (`vars`: the Business pairing's public trust and the import switch given with it, pairing-inputs.mjs) binds each name as a Worker variable with
// its value, as a full deploy would: the receipt records them in its config's variables, no longer as secrets. The names
// it can leave out are those of a pairing that ends, its trust and the installer key of its Business: they are taken off.
// So is the proof secret of a pairing that had one; a pairing that brings one binds it as a secret on the same copy, and the
// change names it by its mark (`ownerProof`, pairing-proof.mjs), never by its value. `locks`: the change also sets the secret that
// holds the owner's choice about the Business (business-access.mjs).
export const installerKeys = 'RER_AGENT_INSTALLER_KEYS';
const secretsSet = ({ownerProof, locks}) => [...(ownerProof === undefined ? [] : [pairingProof]), ...(locks ? [BUSINESS_ACCESS] : [])];
const plainNames = change => change.bindings.filter(name => !secretsSet(change).includes(name));
const plainChange = (vars, bindings) => Boolean(vars) && typeof vars === 'object' && !Array.isArray(vars)
  && Object.keys(vars).every(name => bindings.includes(name)) && bindings.every(name => ([installerKeys, pairingProof, BUSINESS_ASK, BUSINESS_ACCESS].includes(name) || pairedBindings.includes(name)) && !Object.hasOwn(vars, name) || typeof vars[name] === 'string' && vars[name].trim());
// A change that takes the whole trust off ends the pairing, unless it stays under the owner's setting (business-access.mjs).
const endsPairing = ({vars, bindings}) => Boolean(vars) && !Object.hasOwn(vars, BUSINESS_ASK) && pairedBindings.every(name => bindings.includes(name) && !Object.hasOwn(vars, name));
const plainBound = (version, vars, bindings) => bindings.every(name => {
  const rows = version?.resources?.bindings?.filter?.(row => row?.name === name);
  return Object.hasOwn(vars, name) ? rows?.length === 1 && rows[0].type === 'plain_text' && rows[0].text === vars[name] : rows?.length === 0;
});
export function recordSecretChange(state, current, {bindings, present, mailOff, importDoor:expectedDoor, vars, ownerProof}, renewedClaim = false) {
  // A native uploader's receipt (a seed's own deploy hook, native-upload.mjs) records no config: its hook binds every
  // setting from its inputs at each deploy, so there is no recorded variable to move. What such a receipt can prove is
  // still checked: the change's Worker version (settlePendingSecret), the import door on that version (below), and
  // /health answering the receipt's source, fingerprint and that version (ownerSecret).
  const config = state.receipt.config;
  if (vars && config) {
    config.vars = {...config.vars, ...vars};
    for (const name of bindings) if (!Object.hasOwn(vars, name)) delete config.vars[name];
    state.receipt.configSha256 = hash(config);
  }
  if (vars && bindings.includes(installerKeys)) delete state.installerKey;
  if (vars && Object.keys(vars).some(name => name === BUSINESS_ASK || pairedBindings.includes(name))) delete state.unpaired;
  if (endsPairing({vars, bindings})) forgetPairing(state);
  if (bindings.includes(pairingProof)) recordProof(state, ownerProof);
  if (vars && Array.isArray(state.receipt.secrets)) state.receipt.secrets = state.receipt.secrets.filter(name => !bindings.includes(name));
  if (bindings.includes(importDoor)) {
    // Earlier pending changes did not save the public default restored by an unset.
    const expected = expectedDoor ?? (present ? 'secret_text' : readImportDoor(current.version.resources.bindings));
    assert(vars ? expected === vars[importDoor] : present ? expected === 'secret_text' : ['absent','on','off'].includes(expected), 'invalid-import-door-change');
    if (config) recordChangedDoor(state.receipt, current, expected);
    else verifyImportDoor(current, expected);
  }
  if (!vars && config) recordSwitchedSettings(state.receipt, bindings, present);
  if (mailOff !== undefined) state.mailOff = mailOff;
  if (renewedClaim) state.receipt.firstClaim.provider = deploymentIdentity(current);
  // An unset of already-absent names records their retirement on the same deployment.
  // A settled write has a successor version; restoring across it could revive old credentials.
  if (present || !sameDeployment(current, state.receipt.provider)) {
    delete state.receipt.previous;
    delete state.receipt.settingsInheritance;
  }
  state.receipt.provider = deploymentIdentity(current);
  const retired = new Set(state.retiredSecrets ?? []);
  for (const binding of bindings) if (present) retired.delete(binding); else retired.add(binding);
  if (retired.size) state.retiredSecrets = [...retired].sort(); else delete state.retiredSecrets;
  delete state.pendingSecret;
}
/** A secret change still pending in the record: what it named, so the refusal can name the command that finishes it. */
export function unsettledSecret({pendingSecret, endingPairings}) {
  return Object.assign(new Error('secret-change-unsettled'), {pendingChange:{business:changedAccess(pendingSecret.bindings, pendingSecret.vars), bindings:pendingSecret.bindings, present:pendingSecret.present && !endsPairing(pendingSecret), ...(endingPairings ? {ends:endingPairings} : {})}});
}
/** The record holds a completed deployment and no change in flight. */
export function assertSettledReceipt(state) {
  assertNoPendingPutBack(state);
  if (state.pendingSecret) throw unsettledSecret(state);
  assert(state.receipt && !state.pendingUpload, 'missing-owner-receipt');
}
export function assertNoPendingPutBack(state) {
  if (state.pendingPutBack) throw Object.assign(new Error('Finish the interrupted rer deploy --put-back before changing this installation.'), {unfinishedPutBack:state.pendingPutBack.versionId});
}
// The version history must link its newest entry to the starting version on the receipt (servingHistory).
// A confirming rotation records a second starting point before its PUT. Recovery may
// also see the original successor if that second PUT never took effect.
async function pendingSuccessor(api, worker, {pendingSecret, receipt}, preflight) {
  const {versionId, repeatVersionId} = pendingSecret;
  if (versionId !== receipt.provider.versionId) return;
  const versions = (await api.request(`/workers/scripts/${worker}/versions`))?.items;
  if (!Array.isArray(versions)) return;
  const ids = servingHistory(versions, receipt).map(item => item?.id);
  if (!ids.every(uuid) || new Set(ids).size !== ids.length) return;
  if (ids[1] === versionId && (!repeatVersionId || preflight && ids[0] === repeatVersionId)) return ids[0];
  if (repeatVersionId && ids[1] === repeatVersionId && ids[2] === versionId) return ids[0];
}
/** A secret change rer recorded as pending but never confirmed (a lost response, or a run that
 * ended before the change settled). It is that change only when the Worker's versions list shows
 * exactly one version after the recorded starting version and it is the live one, with the build
 * fingerprint of the receipt and the other secret names unchanged: adopt its version. A one-secret
 * change must also keep the receipt's exact script etag. A confirming PUT also records its
 * own starting version before it writes; its immediate successor can be recovered by the
 * same checks. A several-secret copy must carry its marker and run the starting version's own
 * code (the same etag, or the same entry point and modules when Cloudflare gave it a new etag).
 * A copy whose version settings differ from the starting version's (one an older rer uploaded
 * without the live limits) is still this change and is adopted; `notice` names the settings so
 * the next full deploy puts them back. A copy uploaded but never deployed is deployed by
 * `deployCopy` when given and when it runs what the live version runs; one that does not is
 * never deployed and leaves the live Worker unchanged. Anything later is left to the identity
 * check, which refuses it. */
export async function settlePendingSecret(api, worker, state, {preflight = false, expectedProvider, observe, confirm, deployCopy, notice, acknowledged = false} = {}) {
  assertNoPendingPutBack(state);
  if (!state.pendingSecret || !state.receipt) return false;
  let live;
  try { live = await activeWorker(api, worker); }
  catch (error) {
    // A secret DELETE returns no version ID. Only the GET of the sole serving version
    // can match here, and history must independently identify it as our successor.
    const id = error.providerCall?.operation?.split('/').at(-1);
    if (preflight || !versionNotYetReadable(error, worker, id, {allowMissingWorker:false})
      || await pendingSuccessor(api, worker, state, preflight) !== id) throw error;
    observe?.(null);
    return false; // The post-write loop rechecks the whole deployment within its existing window.
  }
  // An identity-bound caller can recover a pending copy only from its expected deployment.
  if (expectedProvider && !live) throw refuse('owned-resource-missing', 'worker', worker);
  if (expectedProvider && !sameDeployment(live, expectedProvider)) throw refuse('owned-resource-replaced', 'worker', worker);
  if (sameDeployment(live, state.receipt.provider)) {
    // Both deployment and newest version must corroborate an unapplied write.
    // A stale deployment alone must not erase an accepted but unsettled intent.
    const items = (await api.request(`/workers/scripts/${worker}/versions`))?.items;
    const versions = Array.isArray(items) ? servingHistory(items, state.receipt) : undefined;
    const listed = Boolean(versions) && versions.every(item => uuid(item?.id)) && new Set(versions.map(item => item.id)).size === versions.length;
    const copy = listed && versions[0]?.id !== live.versionId ? await undeployedCopy(api, worker, state, versions, live) : null;
    if (copy?.keeps && deployCopy) { await deployCopy(copy.id); return settlePendingSecret(api, worker, state, {preflight, observe, confirm, notice}); }
    // The newest version is the live one, or a copy rer will never deploy: nothing was applied.
    const unchanged = listed && (versions[0]?.id === live.versionId || copy?.keeps === false);
    observe?.(unchanged ? live : null);
    if (!preflight || !unchanged) return false;
    delete state.pendingSecret;
    return true;
  }
  observe?.(live);
  const {versionId, repeatVersionId, copy} = state.pendingSecret;
  if (!live || !copy && live.etag !== state.receipt.provider.etag || deployedFingerprint(live.settings) !== state.receipt.fingerprint) return false;
  if (await pendingSuccessor(api, worker, state, preflight) !== live.versionId) return false;
  if (copy && (live.version?.annotations?.['workers/message'] !== copyMessage(copy) || !await sameScript(api, worker, state.receipt.provider, live))) return false;
  const rows = await api.request(`/workers/scripts/${worker}/secrets`);
  const names = secretNames(rows), {bindings, present, vars} = state.pendingSecret, set = secretsSet(state.pendingSecret);
  const secret = binding => set.includes(binding) || present && !vars;
  if (!names || bindings.some(binding => names.includes(binding) !== secret(binding)) || vars && !plainBound(live.version, vars, plainNames(state.pendingSecret))) return false;
  const priorNames = await pendingSecretNames(api, worker, state);
  const otherNames = names.filter(name => !bindings.includes(name));
  if (!priorNames || priorNames.length !== otherNames.length || !priorNames.every(name => otherNames.includes(name))) return false;
  if (confirm && !repeatVersionId) { await confirm(live); return false; }
  const start = copy ? await api.request(`/workers/scripts/${worker}/versions/${versionId}`).catch(error => { if (error.status === 404) return null; throw error; }) : null;
  if (copy && (!keepsMailGrant(live.version, state.receipt) || !keepsOtherBindings(live.version, start, new Set(bindings)))) return false;
  const drift = start?.id === versionId ? settingsDrift(live.version, start) : [];
  // A renewal seen only afterwards (a lost answer, a later run, a repeated PUT) is recorded
  // as this record's version, but its first-claim proof stays behind: see renewedFirstClaim.
  const renewedClaim = state.pendingSecret.renewFirstClaim === true && acknowledged && !repeatVersionId && !copy
    && present && bindings.length === 1 && bindings[0] === state.receipt.firstClaim?.tokenField && await renewedFirstClaim(api, worker, state, live);
  recordSecretChange(state, live, state.pendingSecret, renewedClaim);
  const other = drift.filter(key => key !== 'limits');
  if (drift.length) notice?.(`Worker ${worker}: recorded the secret copy rer made for ${bindings.join(', ')}; it does not carry the starting version's ${drift.join(', ')}.${drift.includes('limits') ? ' The next full rer deploy of this environment uploads the declared limits again.' : ''}${other.length ? ` Set ${other.join(', ')} again in Cloudflare if the Worker needs them.` : ''}`);
  return true;
}
/** Settle a pending secret change under the state lock, before a plan reads the retired list. */
export async function settleOwnerState({api: provider, target, statePath, settle = {}, notice}) {
  const api = withSettledLists(withScopeHints(provider),settle);
  return withStateLock(statePath, async () => {
    const state = await readOwnerState(statePath, target);
    if (await settlePendingSecret(api, target.worker, state, {preflight:true, notice})) await writeOwnerState(statePath, state);
    return state;
  });
}
export const sameDeployment = (a, b) => a?.versionId === b?.versionId && a?.deploymentId === b?.deploymentId && a?.etag === b?.etag;

/** Both marks rer's upload puts on a version: the build binding and the version annotation.
 * A native uploader (Wrangler) sets the same two: the fingerprint var and `--message rer-deploy:<fp>` (native-upload.mjs). */
export const uploadMessage = fingerprint => `rer-deploy:${fingerprint}`;
export const carriesUpload = (live, fingerprint) => typeof fingerprint === 'string' && deployedFingerprint(live?.settings) === fingerprint && live.version?.annotations?.['workers/message'] === uploadMessage(fingerprint);
export function matchesPendingUpload(pending, live) {
  return Boolean(live && pending && carriesUpload(live, pending.fingerprint)
    && (!pending.firstClaim || pending.firstClaim.uploadVersionId === live.versionId)
    && (pending.provider ? sameDeployment(live, pending.provider) : !sameDeployment(live, pending.previous)));
}
// How long one run reads the live Worker for an upload whose answer did not settle it.
const LOST_UPLOAD_MS = 30000;
// A gateway error, a timeout, or a lost or unreadable answer: Cloudflare may still have applied the upload.
const unsettledUpload = error => error?.status >= 500 || ['provider-transport-failed','malformed-response'].includes(error?.message);
export const deploymentIdentity = live => ({versionId:live.versionId,deploymentId:live.deploymentId,etag:live.etag});
/** Record an upload's intent just before it is sent: its fingerprint, and the live identity this
 * record verified as its own right before it (if any), so a retry still recognizes that Worker
 * when the upload never landed. An upload over a live Worker keeps an unresolved first-owner
 * proof beside its intent; a Worker that does not exist has nothing to inherit. */
export function beginUpload(state, fingerprint, current) {
  const held = current ? heldFirstClaim(state) : undefined;
  state.pendingUpload = {fingerprint,...(current ? {previous:deploymentIdentity(current)} : {}),...(held ? {heldFirstClaim:held} : {})};
}
/** The receipt that replaces this record's keeps an unresolved first-owner proof on the version
 * that proved it, so it can never pass for the new version's own. */
export function keepFirstClaim(state, receipt) {
  const held = heldFirstClaim(state);
  if (held) receipt.firstClaim = held;
  return receipt;
}
/** A completed receipt or the exact identity of an interrupted successful upload proves ownership.
 * An upload whose response or readback was lost is this deploy's own when the live version carries
 * the fingerprint saved just before its PUT: rer records its ids, as a completed readback would. */
export async function checkWorkerIdentity(api, worker, state, save, {adoptSettings = false, unpair = false, notice} = {}) {
  const live = await activeWorker(api, worker);
  const pending = state.pendingUpload;
  if (pending && !pending.provider && matchesPendingUpload(pending, live)) {
    pending.provider = deploymentIdentity(live);
    state.owned.worker = {status:'created'}; await save();
    return live;
  }
  const expected = pending?.provider ?? pending?.previous ?? state.receipt?.provider;
  // What was seen, for operator text (native-upload.mjs ownershipMessage): ids and fingerprints only.
  const observed = {versionId:live?.versionId, expected:expected?.versionId, pending:pending?.fingerprint, fingerprint:deployedFingerprint(live?.settings)};
  if (!expected) throw Object.assign(refuse('uncertain-resource-create','worker',worker), {observed});
  if (live && sameDeployment(live, expected)) return live;
  if (adoptSettings && !pending && !state.pendingSecret && state.owned.worker?.status === 'created' && state.receipt) {
    const adopt = async (successor, note, {sameVersion = false} = {}) => {
      const provider = deploymentIdentity(successor);
      state.settingsAdoption = {note,previous:expected,provider};
      // The version before this one is proven by version IDs, which a new deployment of the same version keeps.
      if (!sameVersion) { delete state.receipt.previous; delete state.receipt.settingsInheritance; }
      state.receipt.provider = provider;
      await save();
      notice?.(`Worker ${worker}: ${note}`);
      return successor;
    };
    if (await redeployedVersion(api, worker, state, live)) return adopt(live, redeployedNote, {sameVersion:true});
    const successor = await settingsSuccessor(api, worker, state, live);
    if (successor) return adopt(successor, settingsAdoptionNote);
    // The five trust settings deleted by hand in Cloudflare end the pairing. Only some of them gone ends nothing yet,
    // unless this run unpairs: its new version takes off the rest.
    const ended = await deletedTrust(api, worker, state, live);
    if (ended?.left.length && !unpair) throw Object.assign(refuse('owned-resource-replaced','worker',worker), {observed,trustLeft:ended.left});
    if (ended) { forgetPairing(state); return adopt(ended.live, ended.left.length ? unpairingNote : unpairedNote); }
    const back = await wentBack(api, worker, state, live);
    if (back) throw Object.assign(refuse('owned-resource-replaced','worker',worker), {observed,wentBack:back});
  }
  throw Object.assign(refuse('owned-resource-replaced','worker',worker), {observed});
}
/** The live Worker this record owns, or null when it is absent and was never confirmed created. */
export async function checkOwnedWorker(api, worker, state, save, options) {
  const settings = await workerSettings(api, worker);
  if (settings === null) {
    if (state.owned.worker?.status === 'created') throw refuse('owned-resource-missing','worker',worker);
    return null;
  }
  if (!state.owned.worker) throw refuse('resource-name-collision','worker',worker);
  return checkWorkerIdentity(api, worker, state, save, options);
}

/** One deploy per state file. A killed writer's lock is reclaimed only after
 * its PID/start identity is dead, using the local operation's exclusive takeover. */
export async function withStateLock(path, run) {
  await mkdir(dirname(path),{recursive:true,mode:0o700});
  const { fileOperation } = await shared('local/operation.mjs');
  const lock = await fileOperation(`${path}.lock`, undefined, () => new Error('owner-state-locked'));
  try { return await run(); } finally { await lock.release(); }
}

/** Find or create every declared resource under the owner's account, migrate, upload and check health.
 * Ownership preflight precedes provider writes. A re-run of the same build writes nothing. */
export async function ownerDeploy({api: provider, target, plan, artifact, statePath, env = {}, automaticMail = false, restoredDomain = false, providerInput = mailSetting(plan, env, 'MAIL_PROVIDER'), ownerEmailField = 'OWNER_EMAIL', ownerTokenField = 'SETUP_TOKEN', ssoIssuer, fetch = globalThis.fetch, healthOptions = {}, readiness = {}, settle = {}, declaredSecrets = plan.secrets, onProgress, notice}) {
  assert(typeof statePath === 'string' && statePath.length, 'missing-owner-state-path');
  const api = withSettledLists(withScopeHints(provider),settle);
  assert(target?.accountId === api.accountId, 'owner-account-mismatch');
  validatePlan(plan); assertOwnerNames(target, plan);
  for (const item of plan.d1) validateDatabaseMigrations(item);
  return withStateLock(statePath, async () => {
    const {limits, ...basePlan} = plan;
    const effectiveLimits = await limitsForAccount(api, limits, settle.signal, notice && (() => notice(freePlanNotice(plan.crons.length))));
    const effectivePlan = effectiveLimits === undefined ? basePlan : {...basePlan,limits:effectiveLimits};
    for (const source of [importDoorSource, pairingTrustSource, pairingAddress]) Object.defineProperty(effectivePlan, source, {value:plan[source]});
    return deployLocked({api, target, plan:effectivePlan, artifact, statePath, env, automaticMail, restoredDomain, providerInput, ownerEmailField, ownerTokenField, ssoIssuer, fetch, healthOptions, readiness, settle, declaredSecrets, onProgress});
  });
}
async function deployLocked({api, target, plan, artifact, statePath, env, automaticMail, restoredDomain, providerInput, ownerEmailField, ownerTokenField, ssoIssuer, fetch, healthOptions, readiness, settle, declaredSecrets, onProgress}) {
  onProgress?.('Checking resources and deployment requirements');
  let state = await readOwnerState(statePath, target);
  const save = (next = state) => writeOwnerState(statePath, next);
  if (await settlePendingSecret(api, target.worker, state, {preflight:true, notice:onProgress})) await save();
  await checkServiceWorkers(api, plan);
  const priorWorker = await checkOwnedWorker(api, plan.worker, state, save, {adoptSettings:true,notice:onProgress});
  plan = retainPairing(plan, priorWorker, state.receipt, target.environment, proofInput(env) !== undefined);
  // The Worker runs an upload this record never finished: its proof secret is the one that upload set or left out.
  if (state.pendingUpload?.ownerProof !== undefined && matchesPendingUpload(state.pendingUpload, priorWorker)) recordProof(state, state.pendingUpload.ownerProof);
  const ownerProof = plannedProof({env, live:priorWorker, state}), proofSet = ownerProof?.value === undefined ? null : proofMark(ownerProof.value);
  // As in ownerPlan: a pairing setting bound as a variable is no longer one of the declared secrets.
  declaredSecrets = declaredSecrets.filter(({binding}) => !pairedBindings.includes(binding) || !Object.hasOwn(plan.vars,binding));
  let pageWorker = plan.publicWorker ? await checkPublicWorker(api, plan.publicWorker.worker, state, save) : null;
  if (state.pendingSecret) throw unsettledSecret(state);
  const newMailChoice = !automaticMail && choosesMailProvider(plan, env, providerInput);
  const checkMail = async live => {
    const pendingMail = !newMailChoice && matchesPendingUpload(state.pendingUpload, live) ? confirmedPendingMail(state.pendingUpload, live) : undefined;
    if (state.mailOff && (automaticMail || !providerInput && plan.send_email && !pendingMail)) throw new Error('explicit-mail-off');
    checkDomainMailReplacement(live?.settings, plan, env, automaticMail, {receipt:state.receipt, pendingMail, version:live?.version, restoredDomain, providerInput});
    return checkOwnerRecipient({api, state, live, plan, env, ownerEmailField, ssoIssuer, origin:state.receipt?.origin ?? target.origin, fetch});
  };
  const firstClaim = await checkMail(priorWorker);
  const exists = priorWorker !== null, fresh = !exists || newAddress(state);
  // Only a new address gets the time: an older record's address was live before.
  const answered = () => { if (fresh && !state.addressAnsweredAt) state.addressAnsweredAt = new Date().toISOString(); };
  const buckets = await bucketsToDeploy(api, plan, {state, live:priorWorker, unfinished:firstClaim || Boolean(state.pendingUpload)});
  plan = buckets.plan;
  const create = await ownedResourcesToCreate(api, plan, state);
  if (state.installerKey) assert(plan.installerJob === state.installerKey.job && priorWorker, 'installer-job-mismatch');
  // The first claim and installations without a Business pairing keep their ordinary lifecycle.
  // An update of a paired one carries its installer key (provisionInstallerKey).
  const priorVars = state.receipt?.config.vars;
  // A pairing its owner deleted in Cloudflare (owner-settings.mjs) leaves only that ring behind: this upload takes it off.
  const pairedInstall = !unpairedWorker(state, priorWorker) && (state.installerKey || priorVars?.RER_OWNER_CLAIM_INSTALLATION_ID ||
    priorWorker?.settings.bindings.some(row => row.name === 'RER_OWNER_CLAIM_INSTALLATION_ID' || row.name === installerKeys));
  const managedInstaller = plan.installerJob && pairedInstall && priorWorker && !firstClaim && !heldFirstClaim(state);
  const installerKey = live => provisionInstallerKey({target, plan, live, state, statePath, save, signal:settle.signal});
  if (managedInstaller) {
    const ring = await installerKey(priorWorker);
    plan.vars = {...plan.vars, RER_AGENT_INSTALLER_KEYS:ring};
  }
  const pending = state.pendingUpload;
  const authenticatedUpload = matchesPendingUpload(pending, priorWorker);
  const reconstructingMail = pending && !newMailChoice && (restoredDomain || plan.send_email ||
    pending.domainMail || pending.domainMail === undefined && authenticatedUpload);
  if (reconstructingMail && !authenticatedUpload) throw uncertainMail();
  const resumeOnly = reconstructingMail || firstClaim && Boolean(state.pendingUpload);
  const repeatOnly = firstClaim && !state.pendingUpload;
  if ((resumeOnly || repeatOnly) && create.length) throw uncertainMail();
  let preparedSecrets, recordsProvider;
  const provision = async (current,secrets,{requirePendingUpload} = {}) => {
    if (!sameDeployment(priorWorker,current)) throw refuse('owned-resource-replaced','worker',plan.worker);
    // A plan that needs new resources is not the pending upload's own, so it cannot confirm that upload's switch.
    if (requirePendingUpload && create.length) throw unconfirmedImportDoor();
    preparedSecrets = secrets;
    recordsProvider = !automaticMail && providerInput && (plan.vars.MAIL_PROVIDER === providerInput || secrets.missing.includes('MAIL_PROVIDER'));
    // Record intent before each create so a failed or lost response can be inspected on retry.
    if (create.length) onProgress?.('Provisioning Cloudflare resources');
    for (const {kind,item} of create) {
      state.owned[kind][item.name] = {status:'pending'}; await save();
      let row;
      try { row = await resourceKinds[kind].create(api,item); }
      catch (error) {
        if (definiteProviderRefusal(error)) { delete state.owned[kind][item.name]; await save(); }
        throw error;
      }
      assert(findResource([row],kind,item.name) === row, 'invalid-created-resource');
      state.owned[kind][item.name] = {status:'created',...(resourceId(kind,row) === undefined ? {} : {id:resourceId(kind,row)})}; await save();
      await listedAfterCreate(api,kind,item,state.owned[kind][item.name],settle);
    }
  };
  let bootstrapped = false;
  const onResources = async resources => {
    checkOwnedDatabases(state, resources);
    if (plan.publicWorker && !pageWorker) {
      pageWorker = await bootstrapPublicWorker({api, plan, artifact, state, save, window});
      bootstrapped = true;
    }
    if (!exists && !state.owned.worker) { state.owned.worker = {status:'pending'}; await save(); }
  };
  const window = readiness.window ?? readinessWindow({...(healthOptions.now ? {clock:healthOptions.now} : {}), ...(healthOptions.sleep ? {sleep:healthOptions.sleep} : {}), ...readiness});
  readiness = {...readiness,window};
  const upload = `/workers/scripts/${plan.worker}?bindings_inherit=strict`;
  let sentUpload = false, uploadAccepted = false, readBack = false;
  let scheduleUpdate;
  const observed = {...api, async request(path, options) {
    // Even an unchanged Worker can need a schedule repair. Only a refusal
    // of the PUT itself rules out a change, not a subsequent failed GET.
    if (options?.method === 'PUT' && path === `/workers/scripts/${plan.worker}/schedules`) {
      try {
        const result = await api.request(path, options);
        scheduleUpdate = 'accepted';
        return result;
      } catch (error) {
        if (!definiteProviderRefusal(error)) scheduleUpdate = 'uncertain';
        throw error;
      }
    }
    let inheritedFrom;
    const sending = path === upload && options?.method === 'PUT';
    if (sending) {
      await checkSavedResourceIdentities(api, state);
      const current = await checkOwnedWorker(api, plan.worker, state, save);
      if (!sameDeployment(priorWorker,current)) throw refuse('owned-resource-replaced','worker',plan.worker);
      await checkMail(current);
      if (managedInstaller) assert(await installerKey(current) === plan.vars.RER_AGENT_INSTALLER_KEYS, 'installer-key-binding-mismatch');
      if (recordsProvider && providerInput === 'none') state.mailOff = true;
      const metadata = JSON.parse(await options.body.get('metadata').text());
      const fingerprint = deployedFingerprint(metadata);
      assert(typeof fingerprint === 'string' && fingerprint, 'invalid-upload-metadata');
      beginUpload(state, fingerprint, current);
      if (current && sameDeployment(current, state.receipt?.provider) && inheritsSecrets(metadata, current)) inheritedFrom = current.versionId;
      if (!current && !state.receipt) state.pendingUpload.firstClaim = firstClaimIntent(metadata, fingerprint, ownerEmailField, ownerTokenField);
      state.pendingUpload.domainMail = domainMailConfig(plan);
      state.pendingUpload.importDoor = uploadedDoor(metadata);
      if (ownerProof) state.pendingUpload.ownerProof = proofSet;
      try { await save(); }
      catch (error) { throw recordDeployFailure(error,{step:'save Worker upload intent'}); }
      sentUpload = true;
    }
    const result = !sending ? await api.request(path, options) : await api.request(path, options).catch(async error => {
      // The PUT is never sent again. A first restricted upload is known only by the version its own answer names.
      if (!unsettledUpload(error) || unidentifiedFirst(state)) throw error;
      onProgress?.('Cloudflare did not confirm the upload; reading the live Worker');
      const live = await landedUpload({api, worker:plan.worker, previous:priorWorker, matches:live => matchesPendingUpload(state.pendingUpload, live), window:window.begin(LOST_UPLOAD_MS)});
      if (!live) throw error;
      readBack = true;
      onProgress?.('The upload is live; finishing its deployment');
      return {deployment_id:live.versionId};
    });
    if (sending) {
      uploadAccepted = true;
      // A successful upload creates a Worker only when ownership preflight found
      // it absent. Record it before readback, which can fail after creation.
      if (!exists) api.recordCreated?.(`Worker:${plan.worker}`);
      const versionId = uploadVersionId(result);
      // A version found by reading back is not the upload's own acknowledgement: it proves no inherited secrets.
      if (inheritedFrom && versionId && !readBack) {
        state.pendingUpload.settingsInheritance = inheritedLink(inheritedFrom, versionId, state.receipt.settingsInheritance);
        await save();
      }
      if (state.pendingUpload.firstClaim) {
        // Persist the version returned by this PUT before the first readback.
        // Observing an identical build later cannot identify its opaque secrets.
        assert(versionId, 'missing-first-upload-version');
        state.pendingUpload.firstClaim.uploadVersionId = versionId;
        await save();
      }
      const active = await uploadedWorker({api,worker:plan.worker,upload:result,previous:priorWorker,fingerprint:state.pendingUpload.fingerprint,window:window.begin()});
      state.pendingUpload.provider = deploymentIdentity(active);
      state.owned.worker = {status:'created'}; await save();
    }
    return result;
  }};
  const receipt = await deploy({api:observed, plan, artifact, artifactSha256:hash(artifact), previousReceipt:state.receipt ?? undefined, pendingUpload:state.pendingUpload, resumeOnly, repeatOnly,
    // Migrations run inside this run's state lock: no other deploy of this install is running.
    createResources:false, uploadWithoutReceipt:true, locked:true, newAddress:fresh, env, fetch, healthOptions, readiness, declaredSecrets, ownerProof, onProgress, provision, onResources,
    onReceipt: async candidate => {
      const decision = candidate.config.send_email ? false : recordsProvider ? providerInput === 'none' : state.mailOff ?? (!exists || automaticMail ? false : undefined);
      const offChanged = state.mailOff !== decision;
      if (offChanged) state.mailOff = decision;
      if (candidate.changed || !state.receipt) {
        const firstClaim = state.pendingUpload?.firstClaim;
        if (firstClaim) {
          assert(firstClaim.uploadVersionId === candidate.provider.versionId, 'first-upload-version-mismatch');
          candidate.firstClaim = {...firstClaim, provider:candidate.provider};
        } else keepFirstClaim(state, candidate);
        if (state.receipt) {
          const {previous: _, settingsInheritance: __, ...prior} = state.receipt;
          const inherited = state.pendingUpload?.settingsInheritance;
          if (inherited?.from === prior.provider.versionId && inherited.to === candidate.provider.versionId) candidate.settingsInheritance = inherited;
          candidate.previous = prior;
          keepWayBack(candidate, state.receipt);
        }
        // Keep the pending identity and previous receipt until the rename succeeds.
        const next = {...state, receipt:candidate};
        delete next.pendingUpload;
        delete next.pendingSecret;
        if (ownerProof) recordProof(next, proofSet);
        if (pairedBindings.some(name => candidate.config.vars?.[name] !== undefined || candidate.secrets.includes(name))) delete next.unpaired;
        try { await writeOwnerState(statePath, next); }
        catch (error) { throw recordDeployFailure(error,{step:'save deployment receipt'}); }
        state = next;
      } else {
        // The recorded version is live and verified: an upload that never took its place is over.
        const over = Boolean(state.pendingUpload);
        delete state.pendingUpload;
        if (over || offChanged) await save();
      }
    },
    // Keep each first-health attempt beside the identity it belongs to.
    onHealth: async candidate => { if (candidate.changed) { state.receipt = candidate; if (candidate.health.ok) answered(); await save(); } }}).catch(error => {
      if (error.absentMigrations) error.recordedSource = state.receipt?.source?.sha;
      if (error instanceof Error && scheduleUpdate) error.scheduleUpdate = scheduleUpdate;
      if (error instanceof Error && (bootstrapped || state.owned.publicWorker?.pending)) error.unverifiedPublicWorker = true;
      // The PUT can take effect even if its response is lost. A refusal of a
      // later read cannot establish that an accepted PUT failed.
      if (error instanceof Error && state.pendingUpload &&
          (uploadAccepted || authenticatedUpload || sentUpload && !definiteProviderRefusal(error))) {
        error.unverifiedUpload = true;
        if (unidentifiedFirst(state)) error.unidentifiedFirstUpload = true;
      }
      throw error;
    });
  if (fresh && !state.addressAnsweredAt) { answered(); await save(); }
  let publicWorker;
  if (plan.publicWorker) {
    try {
      publicWorker = await deployPublicWorker({api, plan, artifact, receipt, env, state, save, live:pageWorker, ownerTokenField, window, onProgress});
      state.receipt.publicWorker = {worker:publicWorker.worker, origin:publicWorker.origin, provider:publicWorker.provider};
      await save();
    } catch (error) {
      error.receipt = receipt;
      error.unverifiedPublicWorker = true;
      if (publicWorker) recordDeployFailure(error,{step:'save public Worker receipt'});
      throw error;
    }
  }
  const {missing:sentSecrets,unset:unsetSecrets,defaulted:defaultedSecrets} = preparedSecrets;
  return {...(publicWorker ? {publicWorker} : {}), receipt, created:create.map(({kind,item}) => `${kind}:${item.name}`), bucketsLeftOut:buckets.leftOut, sentSecrets, unsetSecrets, defaults:publicBindings(preparedSecrets), defaultedSecrets, freshUpload:!exists && receipt.changed, newAddress:fresh, schedulesWritten:scheduleUpdate !== undefined};
}

/** Independent read-only health of the last owner deployment recorded in the state file. */
export async function ownerHealth({api: provider, target, plan, statePath, fetch = globalThis.fetch, healthOptions = {}}) {
  const api = withSettledLists(withScopeHints(provider),{signal:healthOptions.signal});
  validatePlan(plan); assertOwnerNames(target, plan);
  const state = await readOwnerState(statePath, target);
  assert(state.receipt, 'missing-owner-receipt');
  const {vars = {}} = state.receipt.config ?? {};
  plan = {...deployedBuckets(plan, state.receipt), secrets:plan.secrets.filter(({binding}) => !pairedBindings.includes(binding) || !Object.hasOwn(vars,binding))};
  return verifyHealth({...healthOptions, api, plan, receipt:state.receipt, fetch,
    checkResources:resources => checkOwnedDatabases(state, resources)});
}
