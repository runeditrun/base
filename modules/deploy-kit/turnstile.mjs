import { assert } from './validation.mjs';
import { turnstileNeed } from './turnstile-need.mjs';
import { activeWorker } from './worker.mjs';
import { secretNames } from './owner-secret-names.mjs';
import { ownerSecret } from './owner-secret.mjs';
import { readOwnerState, withScopeHints, sameDeployment, assertSettledReceipt, refuse } from './owner.mjs';

// The host names the widget must allow: where the Worker answers and the app origin it was given (originVar).
function widgetHosts(declaration, receipt, target) {
  const origins = [receipt.origin ?? target.origin, declaration.originVar ? receipt.config?.vars?.[declaration.originVar] : undefined];
  return [...new Set(origins.filter(value => typeof value === 'string' && value).map(value => new URL(value).hostname))];
}

// rer names the widget it makes after the Worker, so a later deploy finds it again instead of making another.
async function ownWidget(api, worker, hosts) {
  const rows = await api.request('/challenges/widgets?per_page=25');
  assert(Array.isArray(rows), 'invalid-turnstile-widget-list');
  const found = rows.find(row => row?.name === worker && typeof row.sitekey === 'string');
  if (!found) return api.request('/challenges/widgets', {method:'POST', body:{name:worker, domains:hosts, mode:'managed'}});
  const widget = await api.request(`/challenges/widgets/${encodeURIComponent(found.sitekey)}`);
  const domains = Array.isArray(widget?.domains) ? widget.domains : [];
  if (hosts.every(host => domains.includes(host))) return widget;
  const {sitekey, name, mode, secret} = widget;
  return {...await api.request(`/challenges/widgets/${encodeURIComponent(sitekey)}`, {method:'PUT', body:{name, mode, domains:[...new Set([...domains, ...hosts])]}}), secret};
}

/** Makes the declared widget exist for this environment's Worker and binds its two keys, unless the Worker holds both.
 * With `delegate` (a deploy under a Business grant) the Business makes the widget and writes its secret to the Worker
 * itself in one secret write, which rer records as its own change; rer then binds the site key the Business returns.
 * Without it rer uses the deploy's Cloudflare token and binds both keys in one Worker version. The widget's secret
 * never leaves this process except to the Worker. Returns `{status:'held'|'created', sitekey?, hosts}`. */
export async function ownerTurnstile({api: provider, target, statePath, declaration, delegate, addSecret, secretOptions = {}}) {
  const need = turnstileNeed(declaration);
  if (!need) return {status:'none'};
  const api = withScopeHints(provider);
  const state = await readOwnerState(statePath, target);
  assertSettledReceipt(state);
  const live = await activeWorker(api, target.worker);
  if (!live || !sameDeployment(live, state.receipt.provider)) throw refuse('owned-resource-replaced', 'worker', target.worker);
  const names = secretNames(await api.request(`/workers/scripts/${target.worker}/secrets`));
  assert(names, 'invalid-secret-list');
  const hosts = widgetHosts(declaration, state.receipt, target);
  if (names.includes(need.siteKey) && names.includes(need.secret)) return {status:'held', hosts};
  const secretChange = changes => ownerSecret({...secretOptions, api:provider, target, statePath, changes});
  if (delegate) {
    let answer;
    await secretChange([{binding:need.secret, write:async () => { answer = await delegate({worker:target.worker, binding:need.secret, hosts}); }}]);
    assert(typeof answer?.sitekey === 'string' && answer.sitekey.trim(), 'invalid-turnstile-answer');
    await secretChange([{binding:need.siteKey, value:answer.sitekey}]);
    return {status:'created', by:'business', sitekey:answer.sitekey, hosts:Array.isArray(answer.domains) ? answer.domains : hosts};
  }
  const widget = await ownWidget(api, target.worker, hosts);
  assert(typeof widget?.sitekey === 'string' && typeof widget.secret === 'string' && widget.secret, 'invalid-turnstile-widget');
  addSecret?.(widget.secret);
  await secretChange([{binding:need.siteKey, value:widget.sitekey}, {binding:need.secret, value:widget.secret}]);
  return {status:'created', by:'token', sitekey:widget.sitekey, hosts};
}
