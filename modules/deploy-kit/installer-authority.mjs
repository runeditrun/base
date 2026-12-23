import { paired } from '../../cli/business/local-commands.mjs';
import { mcpClient } from '../../cli/business/questions.mjs';
import { assert } from './validation.mjs';

export function installationBinding(live, name) {
  const settings = live.settings.bindings.filter(row => row.name === name);
  const serving = live.version.resources.bindings.filter(row => row.name === name);
  if (!settings.length && !serving.length) return;
  assert(settings.length === 1 && serving.length === 1 && settings[0].type === 'plain_text'
    && serving[0].type === 'plain_text' && typeof settings[0].text === 'string'
    && settings[0].text === serving[0].text, 'installer-binding-unconfirmed');
  return settings[0].text;
}

// A deploy under a Business grant (RER_BUSINESS_GRANT, set by rer business run) acts for that Business, so the Business
// confirms it. Select it from the already-serving pairing. Nothing in the incoming
// seed can choose the server that receives the manager's Business credential.
export async function installerAuthority({target, plan, live, state, signal}) {
  const retained = name => {
    const value = installationBinding(live, name);
    assert(value && state.receipt?.config?.vars?.[name] === value && plan.vars[name] === value, 'installer-pairing-mismatch');
    return value;
  };
  const issuer = retained('RER_OWNER_CLAIM_ISSUER');
  const installationId = retained('RER_OWNER_CLAIM_INSTALLATION_ID');
  // The address the Business knows the tool by: its own domain, or workers.dev.
  const origin = plan.vars.RER_OWNER_CLAIM_APP_ORIGIN;
  try {
    const {state:manager, api} = await paired();
    assert(manager.origin === issuer && api.origin === issuer, 'installer-issuer-mismatch');
    const door = await mcpClient(api, manager, {signal});
    const {installation} = await door('installation.status', {installation_id:installationId});
    const {grants, stopped} = await door('read_handover');
    assert(installation?.id === installationId && installation.business_id === manager.businessId
      && installation.state?.lifecycle === 'active' && installation.state.selfHost?.origin === origin
      && installation.state.selfHost.releaseId && installation.state.selfHost.verifiedAt, 'installer-installation-mismatch');
    assert(stopped === false && grants.some(grant => grant.id === process.env.RER_BUSINESS_GRANT
      && grant.state === 'approved' && grant.executor_id === manager.executorId && grant.account_id === target.accountId
      && grant.permissions.includes('workers:write')), 'installer-manager-unavailable');
    // The authority names the Business, not the computer: the executor is checked above (it must hold this
    // Business's approved grant) but a re-Connect or a new computer for the same Business keeps the same key.
    // `origin` is the Worker's own workers.dev address, so a tool that moves to its own domain keeps its key too.
    return {issuer, business:manager.businessId, installationId, origin:target.origin,
      account:target.accountId, project:target.project, worker:target.worker, environment:target.environment, job:plan.installerJob};
  } catch {
    throw new Error('installer-manager-authority-unavailable');
  }
}
