import { importDoor } from './pairing-inputs.mjs';
import { assert, stable } from './validation.mjs';
/** Every request reaches the Worker first, so its routing, origin admission and private-path
 * refusals decide what is served; the Worker serves built files from env.ASSETS itself.
 * `rer verify` serves the local build with this same setting (cli/hosted-output.mjs). */
export const RUN_WORKER_FIRST = true;
/** A Worker's global fetch() reaches a sibling Worker's workers.dev address on the same Cloudflare account only
 * with `global_fetch_strictly_public`; without it Cloudflare answers 404 (error 1042). Every Worker the kit deploys
 * gets it, after the seed's own flags, unless the seed already chose either side (`global_fetch_private_origin`). */
const fetchFlags = ['global_fetch_strictly_public', 'global_fetch_private_origin'];
export function deployedCompatibilityFlags(plan) {
  const flags = plan.compatibilityFlags ?? [];
  return flags.some(flag => fetchFlags.includes(flag)) ? flags : [...flags, fetchFlags[0]];
}
const plainTextBinding = (name, text) => ({type:'plain_text',name,text});
export function deployVersionBinding(source) {
  return source.version ? plainTextBinding('RER_DEPLOY_VERSION', source.version) : undefined;
}
/** `source` is the artifact's: its commit, and the released version (package.json) when the build had one. */
export function renderConfig(plan, resources, accountId, source, fingerprint, main, hasAssets = false) {
  const version = deployVersionBinding(source);
  return { name:plan.worker, account_id:accountId, main, compatibility_date:plan.compatibilityDate, compatibility_flags:deployedCompatibilityFlags(plan), workers_dev:plan.workersDev !== false,
    ...(plan.limits === undefined ? {} : {limits:plan.limits}),
    ...(hasAssets ? {assets:{directory:'__static',binding:'ASSETS',run_worker_first:RUN_WORKER_FIRST}} : {}),
    vars:{...plan.vars,RER_DEPLOY_SOURCE:source.sha,RER_DEPLOY_FINGERPRINT:fingerprint,...(version ? {[version.name]:version.text} : {})}, version_metadata:{binding:'RER_VERSION'},
    d1_databases:resources.d1.map(x => ({binding:x.binding,database_name:x.name,database_id:x.id})), r2_buckets:resources.r2.map(x => ({binding:x.binding,bucket_name:x.name})),
    queues:{producers:resources.queues.map(x => ({binding:x.binding,queue:x.name})), consumers:plan.queues.filter(x => x.consumer).map(x => ({queue:x.name,...(x.deadLetterQueue ? {dead_letter_queue:x.deadLetterQueue} : {}),max_batch_size:x.consumer.batch_size,max_retries:x.consumer.max_retries,...(x.consumer.max_wait_time_ms === undefined ? {} : {max_batch_timeout:x.consumer.max_wait_time_ms/1000}),...(x.consumer.max_concurrency === undefined ? {} : {max_concurrency:x.consumer.max_concurrency}),...(x.consumer.retry_delay === undefined ? {} : {retry_delay:x.consumer.retry_delay})}))},
    durable_objects:{bindings:plan.durableObjects.map(x => ({name:x.binding,class_name:x.className}))}, triggers:{crons:plan.crons},
    // Only plans that declare KV add the key, so earlier fingerprints are unchanged.
    ...(resources.kv ? {kv_namespaces:resources.kv.map(x => ({binding:x.binding,id:x.id}))} : {}),
    ...(plan.send_email ? {send_email:plan.send_email} : {}),
    ...(plan.services ? {services:plan.services.map(serviceEntry)} : {}) };
}
const serviceEntry = x => ({binding:x.binding,service:x.service,...(x.entrypoint ? {entrypoint:x.entrypoint} : {}),...(x.props ? {props:x.props} : {})});
function serviceBinding(x) {
  const {binding,...rest} = serviceEntry(x);
  return {type:'service',name:binding,...rest};
}
export function bindingsFor(config, resources, plan) {
  return [ ...(config.assets ? [{type:'assets',name:'ASSETS'}] : []), ...Object.entries(config.vars).map(([name,text]) => plainTextBinding(name,text)), {type:'version_metadata',name:'RER_VERSION'},
    ...resources.d1.map(x => ({type:'d1',name:x.binding,id:x.id})), ...resources.r2.map(x => ({type:'r2_bucket',name:x.binding,bucket_name:x.name})),
    ...(resources.kv ?? []).map(x => ({type:'kv_namespace',name:x.binding,namespace_id:x.id})),
    ...resources.queues.map(x => ({type:'queue',name:x.binding,queue_name:x.name})), ...plan.durableObjects.map(x => ({type:'durable_object_namespace',name:x.binding,class_name:x.className})),
    ...(config.send_email ?? []).map(binding => ({type:'send_email',...binding})),
    ...(plan.services ?? []).map(serviceBinding) ];
}
export function verifyBindings(actual, expected) {
  assert(Array.isArray(actual),'invalid-provider-bindings');
  const names = new Set();
  const grants = expected.filter(x => x.type === 'service' || x.type === 'send_email');
  for (const binding of actual) {
    assert(binding && typeof binding.name === 'string' && binding.name.length && !names.has(binding.name), 'binding-readback-mismatch');
    names.add(binding.name);
    // Provider-added secrets and ordinary bindings can be legitimate, but every service
    // binding grants authority and must be explicitly declared by the caller.
    if (binding.type === 'service' || binding.type === 'send_email') {
      assert(grants.some(x => x.type === binding.type && x.name === binding.name), 'binding-readback-mismatch');
    }
  }
  for (const desired of expected) {
    const rows = actual.filter(x => x.name === desired.name); assert(rows.length === 1,'binding-readback-mismatch');
    if (desired.type === 'send_email') assert(Object.keys(rows[0]).every(key => Object.hasOwn(desired, key)), 'binding-readback-mismatch');
    if (desired.type === 'service') {
      assert(Object.keys(rows[0]).every(key => Object.hasOwn(desired, key) || key === 'environment' && rows[0][key] === 'production'), 'binding-readback-mismatch');
    }
    for (const [key,value] of Object.entries(desired)) assert(stable(rows[0][key]) === stable(value),'binding-readback-mismatch');
  }
}

// Worker settings and the version actually serving traffic must both confirm
// the intended plain import switch and every EMAIL restriction.
export function verifyWorkerBindings(worker, expected) {
  verifyBindings(worker.settings.bindings, expected);
  const domain = expected.some(row => row.type === 'send_email');
  const servingBindings = expected.filter(row => row.type === 'send_email' ||
    row.type === 'plain_text' && [importDoor, 'RER_AGENT_INSTALLER_KEYS'].includes(row.name) || domain && ['MAIL_FROM','MAIL_PROVIDER'].includes(row.name));
  const names = new Set(servingBindings.map(row => row.name));
  const version = worker.version.resources.bindings;
  assert(Array.isArray(version), 'invalid-provider-bindings');
  verifyBindings(version.filter(row => row.type === 'send_email' || names.has(row.name)), servingBindings);
}
