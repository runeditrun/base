import { domainMailIssue } from './domain-mail.mjs';
import { validateImportDoorDefaults } from './pairing-inputs.mjs';
import { createHash } from 'node:crypto';
export const hash = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : stable(value)).digest('hex');
export function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function assert(value, code) { if (!value) throw new Error(code); }
// A refusal of one declared entry names it (`kind:name`) and the rule it broke (`detail`), never a value.
const shown = value => typeof value === 'string' ? (value.length <= 64 && !/[\x00-\x1f\x7f]/.test(value) ? value : JSON.stringify(value.slice(0, 64))) : `(${value === null ? 'null' : typeof value})`;
export function refuseEntry(code, kind, name, detail) { return Object.assign(new Error(code), { resource: `${kind}:${shown(name)}`, ...(detail ? { detail } : {}) }); }
function check(value, code, kind, name, detail) { if (!value) throw refuseEntry(code, kind, name, detail); }
const BINDING_KINDS = { d1: 'D1 database', r2: 'R2 bucket', kv: 'KV namespace', queues: 'queue', durableObjects: 'Durable Object', secrets: 'secret', services: 'service', send_email: 'Email Sending' };
const IDENTIFIER_RULE = 'is not an identifier (letters, digits and underscores, not starting with a digit)';
/** Why a public variable cannot be bound: the rule it broke, naming the binding it collides with; undefined when it can. */
export function publicVariableRule(key, value, bindings) {
  if (!identifier(key)) return { rule: 'name', detail: `Public variable ${shown(key)}: its name ${IDENTIFIER_RULE}.` };
  if (bindings.has(key)) return { rule: 'binding', with: bindings.get(key), detail: `Public variable ${key}: ${bindings.get(key) === 'rer' ? 'rer binds that name itself' : `a ${bindings.get(key)} binding has the same name`}, and a Worker binding name is used once.` };
  if (typeof value !== 'string') return { rule: 'value', detail: `Public variable ${key}: its value is ${value === null ? 'null' : `a ${Array.isArray(value) ? 'list' : typeof value}`}, not text; a public variable is a string.` };
}
export function validCompatibilityDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export const identifier = value => typeof value === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value);
export const resourceName = value => typeof value === 'string' && /^[a-z][a-z0-9-]{2,62}$/.test(value);
/** An account's workers.dev name: one DNS label. */
export const accountNameRule = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const uuid = value => typeof value === 'string' && /^(?!00000000-0000-0000-0000-000000000000)[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
export const hexId = value => typeof value === 'string' && /^[a-f0-9]{32}$/i.test(value) && !/^0+$/.test(value);
export function localPath(value) { assert(typeof value === 'string' && value.length && !value.startsWith('/') && !value.includes('\\') && value.split('/').every(x => x && x !== '.' && x !== '..') && !/[\x00-\x1f]/.test(value), 'invalid-local-path'); return value; }
/** Declared KV namespaces; absent means none. */
export const kvOf = plan => plan.kv ?? [];
export function validateLimits(limits) {
  assert(limits === undefined || limits && typeof limits === 'object' && !Array.isArray(limits)
    && Object.entries(limits).every(([key,value]) => ['cpu_ms','subrequests'].includes(key) && Number.isSafeInteger(value) && value > 0), 'invalid-worker-limits');
}
export function bindingNames(plan) {
  // Every binding name the Worker gets, with what binds it: rer's own deploy metadata first.
  const bindings = new Map(['RER_DEPLOY_SOURCE','RER_DEPLOY_FINGERPRINT','RER_DEPLOY_VERSION','RER_VERSION'].map(name => [name,'rer']));
  const mailIssue = domainMailIssue(plan.send_email, plan.vars);
  if (mailIssue) throw refuseEntry('invalid-email-binding', 'send_email', 'EMAIL', mailIssue);
  const kinds = {send_email:(plan.send_email ?? []).map(({name}) => ({binding:name})),d1:plan.d1 ?? [],r2:plan.r2 ?? [],kv:kvOf(plan),queues:plan.queues ?? [],durableObjects:plan.durableObjects ?? [],secrets:plan.secrets ?? [],services:plan.services ?? []};
  for (const [kind,list] of Object.entries(kinds)) for (const entry of list) {
    check(identifier(entry.binding), 'duplicate-or-invalid-binding', kind, entry.binding, `The ${BINDING_KINDS[kind]} binding ${shown(entry.binding)} ${IDENTIFIER_RULE}.`);
    check(!bindings.has(entry.binding), 'duplicate-or-invalid-binding', kind, entry.binding, `The ${BINDING_KINDS[kind]} binding ${entry.binding} is also ${bindings.get(entry.binding) === 'rer' ? 'a name rer binds itself' : `a ${bindings.get(entry.binding)} binding`}, and a Worker binding name is used once.`);
    bindings.set(entry.binding, BINDING_KINDS[kind]);
  }
  return bindings;
}

export function validateSecretFields(secrets, vars) {
  validateImportDoorDefaults(secrets, vars);
  for (const secret of secrets) check(identifier(secret.environment), 'invalid-secret-environment', 'secrets', secret.binding);
  for (const secret of secrets) check(secret.optional === undefined || secret.optional === true, 'invalid-optional-secret', 'secrets', secret.binding);
  for (const secret of secrets) check(secret.default === undefined || secret.optional === undefined && typeof secret.default === 'string' && secret.default.length > 0 && secret.default.length <= 1024, 'invalid-secret-default', 'secrets', secret.binding);
  for (const secret of secrets) check(secret.publicDefault === undefined || secret.optional === true && typeof secret.publicDefault === 'string', 'invalid-public-secret-default', 'secrets', secret.binding);
}

export function validatePlan(plan) {
  assert(plan?.version === 1 && resourceName(plan.worker) && validCompatibilityDate(plan.compatibilityDate), 'invalid-plan');
  validateLimits(plan.limits);
  for (const key of ['d1','r2','queues','durableObjects','secrets','crons']) assert(Array.isArray(plan[key]), 'invalid-plan-resources');
  // KV is optional so plans written before KV support keep their exact shape.
  assert(plan.kv === undefined || Array.isArray(plan.kv), 'invalid-plan-resources');
  // Service bindings and the workers.dev opt-out are optional so earlier plans keep their exact shape.
  assert(plan.services === undefined || Array.isArray(plan.services) && plan.services.length, 'invalid-plan-resources');
  assert(plan.workersDev === undefined || plan.workersDev === false, 'invalid-plan');
  const bindings = bindingNames(plan);
  validateSecretFields(plan.secrets, plan.vars);
  validateResources(plan);
  validateVariables(plan.vars, bindings);
  return plan;
}

export function validateVariables(vars, bindings) {
  for (const [key,value] of Object.entries(vars ?? {})) {
    const broken = publicVariableRule(key, value, bindings);
    if (broken) throw Object.assign(refuseEntry('invalid-public-variable', 'var', key, broken.detail), { rule: broken.rule, variable: key, ...(broken.with ? { collidesWith: broken.with } : {}) });
  }
}

export function validateResources(plan) {
  for (const kind of ['d1','r2','kv','queues']) {
    const entries = plan[kind] ?? [];
    for (const entry of entries) check(resourceName(entry.name), 'invalid-resource-name', kind, entry.binding);
    const names = entries.map(x => x.name);
    for (const entry of entries) check(names.indexOf(entry.name) === names.lastIndexOf(entry.name), 'duplicate-resource-name', kind, entry.binding);
  }
  for (const entry of plan.r2) check(entry.locationHint === undefined || ['apac','eeur','enam','weur','wnam','oc'].includes(entry.locationHint), 'invalid-r2-location-hint', 'r2', entry.binding);
  for (const entry of plan.r2) check(entry.optional === undefined || entry.optional === true, 'invalid-optional-bucket', 'r2', entry.binding);
  for (const entry of plan.d1) check(Array.isArray(entry.migrations), 'invalid-migrations', 'd1', entry.binding);
  for (const entry of plan.durableObjects) check(identifier(entry.className) && ['sqlite','classic'].includes(entry.storage), 'invalid-durable-object', 'durableObjects', entry.binding);
  for (const item of plan.services ?? []) check(Object.keys(item).every(k => ['binding','service','entrypoint','props','grant'].includes(k)) && resourceName(item.service) && item.service !== plan.worker
    && (item.entrypoint === undefined || identifier(item.entrypoint))
    && (item.props === undefined || Object.keys(item.props).join() === 'allowedHosts' && Array.isArray(item.props.allowedHosts)
      && item.props.allowedHosts.every(host => typeof host === 'string' && /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host))), 'invalid-service-binding', 'services', item.binding);
  for (const item of plan.services ?? []) if (item.grant !== undefined) {
    const grant = item.grant;
    check(item.entrypoint && !item.props && grant && Object.keys(grant).sort().join() === 'allowedHosts,fingerprint,provider,sourceSha'
      && /^[a-f0-9]{40}$/.test(grant.sourceSha) && /^[a-f0-9]{64}$/.test(grant.fingerprint)
      && grant.provider && Object.keys(grant.provider).sort().join() === 'deploymentId,etag,versionId'
      && uuid(grant.provider.versionId) && uuid(grant.provider.deploymentId) && typeof grant.provider.etag === 'string' && grant.provider.etag.length > 0
      && (grant.allowedHosts === null || Array.isArray(grant.allowedHosts) && new Set(grant.allowedHosts).size === grant.allowedHosts.length
        && grant.allowedHosts.every(host => typeof host === 'string' && /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host))), 'invalid-service-grant', 'services', item.binding);
  }
  for (const cron of plan.crons) check(typeof cron === 'string' && /^[\d*/,-]+(?: [\d*/,-]+){4}$/.test(cron), 'invalid-cron', 'cron', cron);
  for (const cron of plan.crons) check(plan.crons.indexOf(cron) === plan.crons.lastIndexOf(cron), 'duplicate-cron', 'cron', cron);
  for (const queue of plan.queues) {
    if (queue.deadLetterQueue !== undefined) check(queue.consumer && resourceName(queue.deadLetterQueue) && queue.deadLetterQueue !== queue.name && plan.queues.some(x => x.name === queue.deadLetterQueue && !x.consumer), 'invalid-dead-letter-queue', 'queues', queue.binding);
    if (queue.consumer !== undefined) {
      check(queue.consumer && typeof queue.consumer === 'object' && !Array.isArray(queue.consumer)
        && Object.keys(queue.consumer).every(k => ['batch_size','max_retries','max_wait_time_ms','max_concurrency','retry_delay'].includes(k))
        && Object.values(queue.consumer).every(x => Number.isSafeInteger(x) && x >= 0), 'invalid-consumer-setting', 'queues', queue.binding);
    }
  }
}
