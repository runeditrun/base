import { originUrl } from './api.mjs';
import { memoryBearer } from './mcp-token-cache.mjs';
import { commandMask } from './run-mask.mjs';
import { businessCommand } from './invocation.mjs';

const seedName = /^[a-z0-9][a-z0-9-]{0,63}$/;
const installationId = /^[a-z0-9][a-z0-9_.:-]{0,199}$/i;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const scopeName = /^[\x21\x23-\x5b\x5d-\x7e]{1,128}$/;

export function appMcpOptions(args) {
 const options = { scopes: [] };
 for (let i = 0; i < args.length; i += 2) {
  const [flag, value] = args.slice(i, i + 2);
  if (!value || value.startsWith('--')) return null;
  if (flag === '--scope' && scopeName.test(value) && !options.scopes.includes(value)) options.scopes.push(value);
  else if (flag === '--app' && !options.app && (uuid.test(value) || seedName.test(value))) options.app = value;
  else if (flag === '--installation-id' && !options.installation && installationId.test(value)) options.installation = value;
  else return null;
 }
 if (!options.app || !options.scopes.length || options.scopes.length > 32 || options.installation && uuid.test(options.app)) return null;
 return options;
}

async function targetOf(business, state, { app, installation }) {
 if (!uuid.test(app)) return { seed: app, installation };
 // Keep broker refusal bodies out of both the MCP reply and stderr.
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
 if (code !== 'seed_token_unavailable') {
  const label = typeof code === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(code) ? ` (${code})` : '';
  return Error(`Business refused app.access${label}. Check the computer’s approval and the app’s access in Business.`);
 }
 if (reason === 'ambiguous-target-installation') return Error('Several installations match this seed. Pass --installation-id for the paired app (seed_token_unavailable).');
 return Error(`This app’s Business pairing or owner verification is incomplete (seed_token_unavailable). Complete pairing with ${businessCommand('call app.pair')} and verify its owner with ${businessCommand('call app.verify_owner')}.`);
}

function mcpResource(value) {
 if (typeof value !== 'string') return false;
 try { return value === `${originUrl(new URL(value).origin)}/mcp`; } catch { return false; }
}

// One pin and masking history per stdio bridge, including across failed handshakes.
export function appGrants(options) {
 const { scopes } = options;
 const live = new Map();
 let pinned;

 function mask(text, requestToken) {
  const now = Date.now();
  for (const [token, expiry] of live) if (expiry <= now) live.delete(token);
  return commandMask([requestToken, ...live.keys()]).text(text);
 }

 async function connect(business, state) {
  if (pinned && (pinned.businessId !== state.businessId || pinned.origin !== state.origin)) {
   throw Error('The paired Business changed. Restart this MCP server to use the new pairing.');
  }
  const { seed, installation } = pinned ?? await targetOf(business, state, options);
  return memoryBearer(async () => {
   const id = pinned?.installation ?? installation;
   const response = await business.requestAppAccess({ seed, scopes, ...(id ? { installation_id: id } : {}) });
   if (response.error || response.result?.isError) throw accessRefusal(response.error?.data ?? response.result?.structuredContent);
   const grant = response.result?.structuredContent;
   const expiry = Date.parse(grant?.expires_at);
   if (!grant || grant.business_id !== state.businessId || grant.seed !== seed || grant.scope !== scopes.join(' ')
    || typeof grant.installation_id !== 'string' || !installationId.test(grant.installation_id)
    || id && grant.installation_id !== id || !mcpResource(grant.resource) || grant.token_type !== 'Bearer'
    || typeof grant.access_token !== 'string' || !/^[A-Za-z0-9._~+/-]+=*$/.test(grant.access_token)
    || !Number.isFinite(expiry) || expiry <= Date.now()) throw Error('Business returned invalid access for the paired app.');
   if (pinned && pinned.resource !== grant.resource) throw Error('The paired app’s MCP address changed. Restart this MCP server to use the new address.');
   pinned ??= { origin: state.origin, businessId: state.businessId, seed, installation: grant.installation_id, resource: grant.resource };
   live.set(grant.access_token, expiry);
   return grant;
  });
 }
 return { connect, mask };
}
