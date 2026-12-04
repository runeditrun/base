import { seedName, uuid } from './app-access.mjs';
import { memoryBearer } from './mcp-token-cache.mjs';
import { commandMask } from './run-mask.mjs';
import { businessCommand } from './invocation.mjs';

async function targetOf(business, state, { app, installation }) {
 if (!uuid.test(app)) return { seed: app, installation };
 // Keep status-lookup refusal bodies out of both the MCP reply and stderr.
 const response = await business.exchange('tools/call', { name: 'installation.status', arguments: { installation_id: app } }).catch(() => null);
 const found = response?.result?.structuredContent?.installation;
 if (response?.error || response?.result?.isError || found?.id !== app || found.business_id !== state.businessId) {
  throw Error('Business could not confirm this installation via installation.status. Check the installation UUID and this computer’s access in Business.');
 }
 let seed;
 try { seed = JSON.parse(found.settings_json)?.business?.target; } catch { /* There is no recorded seed. */ }
 if (typeof seed === 'string' && seedName.test(seed)) return { seed, installation: app };
 throw Error(`This installation has no paired seed in this Business (seed_token_unavailable). Run ${businessCommand('call installations.list --json')}. `
  + `Find installation_id ${app} and use that row’s app ID (the app field) with ${businessCommand('call app.pair')}. `
  + `Deploy the returned trust configuration to this installation, then run ${businessCommand('call app.verify_owner')} for the same app.`);
}

function accessRefusal(detail) {
 const { code, reason } = detail ?? {};
 if (code === 'app_consent_required') return Error('The Business owner must approve this computer, app and requested scopes (app_consent_required).');
 if (code !== 'seed_token_unavailable') return Error(`Business refused app.access (${code}). Check the computer’s approval and the app’s access in Business.`);
 if (reason === 'ambiguous-target-installation') return Error('Several installations match this seed. Pass --installation-id for the paired app (seed_token_unavailable).');
 return Error(`This app’s Business pairing or owner verification is incomplete (seed_token_unavailable). Complete pairing with ${businessCommand('call app.pair')} and verify its owner with ${businessCommand('call app.verify_owner')}.`);
}

// One pin and masking history per stdio bridge, including across failed handshakes.
export function appGrants(options, issue, privateValues) {
 const { scopes } = options;
 const issued = new Set(privateValues);
 let masker = commandMask(privateValues), pinned;

 async function connect(business, state) {
  const { seed, installation } = pinned ?? await targetOf(business, state, options);
  return memoryBearer(async () => {
   const id = pinned?.installation ?? installation;
   const response = await business.exchange('tools/call', { name: 'app.access', arguments: { seed, scopes, ...(id ? { installation_id: id } : {}) } });
   if (response.error || response.result?.isError) throw accessRefusal(response.error?.data ?? response.result?.structuredContent);
   const meta = response.result.structuredContent;
   if (pinned && pinned.resource !== meta.resource) throw Error('The paired app’s MCP address changed. Restart this MCP server to use the new address.');
   const request = { business_id: state.businessId, seed, installation_id: meta.installation_id, resource: meta.resource, scopes, consent_id: meta.consent_id };
   const grant = await issue(request);
   const expiry = Date.parse(grant?.expires_at);
   const now = Date.now();
   if (!grant || grant.business_id !== request.business_id || grant.seed !== seed || grant.scope !== scopes.join(' ')
    || grant.installation_id !== request.installation_id || grant.resource !== request.resource || grant.consent_id !== request.consent_id
    || typeof grant.token_id !== 'string' || !uuid.test(grant.token_id) || grant.token_type !== 'Bearer'
    || typeof grant.access_token !== 'string' || !/^[A-Za-z0-9._~+/-]+=*$/.test(grant.access_token)
    || !Number.isInteger(grant.expires_in) || grant.expires_in < 1 || grant.expires_in > 300
    || !(expiry > now) || expiry > now + grant.expires_in * 1000
    || Object.hasOwn(meta, 'consent_expires_at') && expiry > Date.parse(meta.consent_expires_at)) {
    throw Error('Business returned invalid access for the paired app.');
   }
   pinned ??= { seed, installation: grant.installation_id, resource: grant.resource };
   issued.add(grant.access_token);
   masker = commandMask([...issued]);
   return { access_token: grant.access_token, expires_at: grant.expires_at, resource: grant.resource };
  });
 }
 return { connect, mask: text => masker.text(text) };
}
