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

// A refused grant names its cause (the code) and the way on (`detail`, which rer deploy prints below it).
const refused = (code, detail) => Object.assign(new Error(code), {detail: `${detail} Nothing was uploaded.`});
const ownLogin = "The company's own Cloudflare login updates this tool without a grant.";

// Reads what the Business says about this computer, the tool and the grant.
async function askBusiness({issuer, installationId, signal}) {
  const {state:manager, api} = await paired().catch(error => {
    throw refused('installer-computer-not-connected', `${error.message} ${ownLogin}`);
  });
  if (manager.origin !== issuer || api.origin !== issuer) throw refused('installer-other-business',
    `This computer is connected to another Business server than the one the tool is paired with. Deploy from a computer connected to the tool's own Business. ${ownLogin}`);
  try {
    const door = await mcpClient(api, manager, {signal});
    const {installation} = await door('installation.status', {installation_id:installationId});
    const {grants, stopped} = await door('read_handover');
    return {manager, installation, grants, stopped};
  } catch (error) {
    if (signal?.aborted) throw error;
    throw refused('installer-business-unconfirmed',
      `The Business did not confirm the grant: ${error.message} Run the deploy again once it answers. ${ownLogin}`);
  }
}

function checkInstallation({installation, manager, installationId, origin}) {
  if (installation?.id !== installationId || installation.business_id !== manager.businessId) throw refused('installer-other-business',
    `This tool does not belong to ${manager.businessId}, the Business this computer is connected to. Deploy from a computer connected to the tool's own Business. ${ownLogin}`);
  const {lifecycle, selfHost} = installation.state ?? {};
  if (lifecycle !== 'active') throw refused('installer-installation-inactive',
    `The Business lists this tool as ${lifecycle ?? 'not active'}. Make it active there, then run the deploy again. ${ownLogin}`);
  if (selfHost?.origin !== origin) throw refused('installer-address-unconfirmed',
    `The Business knows this tool at ${selfHost?.origin ?? 'no address'}, not at the address it is paired for. Pair it again at the address it has now: app.pair in the Business, then rer deploy --pair with the file it gives. ${ownLogin}`);
  if (!selfHost.releaseId || !selfHost.verifiedAt) throw refused('installer-owner-unverified',
    `The Business has not verified this tool's owner yet. Call app.verify_owner in the Business, then run the deploy again. ${ownLogin}`);
}

function checkGrant({grants, stopped, manager, target}) {
  if (stopped !== false) throw refused('installer-business-stopped', 'The owner has stopped agent work in this Business. Ask the owner to start it again, then run the deploy again.');
  const id = process.env.RER_BUSINESS_GRANT, grant = grants.find(item => item.id === id);
  const again = 'Ask the Business for a deploy grant for this computer and this Cloudflare account, and run the deploy under it.';
  if (!grant) throw refused('installer-grant-unknown', `The Business lists no grant ${id}. ${again} ${ownLogin}`);
  if (grant.state !== 'approved') throw refused('installer-grant-not-approved', `Grant ${id} is ${grant.state}, not approved. Have the owner approve it, or ask for a new one. ${ownLogin}`);
  if (grant.executor_id !== manager.executorId) throw refused('installer-grant-other-computer', `Grant ${id} was given to another computer. ${again} ${ownLogin}`);
  if (grant.account_id !== target.accountId) throw refused('installer-grant-other-account', `Grant ${id} is for another Cloudflare account than the one this tool runs in. ${again} ${ownLogin}`);
  if (!grant.permissions.includes('workers:write')) throw refused('installer-grant-without-deploy', `Grant ${id} does not allow a deploy (workers:write). ${again} ${ownLogin}`);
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
  const said = await askBusiness({issuer, installationId, signal});
  // The address the Business knows the tool by: its own domain, or workers.dev.
  checkInstallation({...said, installationId, origin:plan.vars.RER_OWNER_CLAIM_APP_ORIGIN});
  checkGrant({...said, target});
  // The authority names the Business, not the computer: the executor is checked above (it must hold this
  // Business's approved grant) but a re-Connect or a new computer for the same Business keeps the same key.
  // `origin` is the Worker's own workers.dev address, so a tool that moves to its own domain keeps its key too.
  return {issuer, business:said.manager.businessId, installationId, origin:target.origin,
    account:target.accountId, project:target.project, worker:target.worker, environment:target.environment, job:plan.installerJob};
}
