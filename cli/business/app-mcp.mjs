import { originUrl } from './api.mjs';
import { mcpHeaders, mcpProtocolVersion } from './questions.mjs';
import { memoryBearer, withMcpBearer } from './mcp-token-cache.mjs';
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
 const response = await business.exchange('tools/call', { name: 'installation.status', arguments: { installation_id: app } });
 const found = response.result?.structuredContent?.installation;
 let seed;
 try { seed = JSON.parse(found?.settings_json)?.business?.target; } catch { /* There is no recorded seed. */ }
 if (found?.id === app && found.business_id === state.businessId && typeof seed === 'string' && seedName.test(seed)) return { seed, installation: app };
 throw Error('This installation has no paired seed in this Business. Use --app SEED with the app’s pairing name (seed_token_unavailable).');
}

function accessRefusal(result) {
 const { code, reason } = result?.structuredContent ?? {};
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

export async function appMcpClient(business, state, options) {
 const { seed, installation } = await targetOf(business, state, options);
 const { scopes } = options;
 let pinned, sequence = 0;
 const cache = memoryBearer(async () => {
  const id = pinned?.installation_id ?? installation;
  const response = await business.exchange('tools/call', {
   name: 'app.access', arguments: { seed, scopes, ...(id ? { installation_id: id } : {}) },
  });
  if (response.error || response.result?.isError) throw accessRefusal(response.result);
  const grant = response.result?.structuredContent;
  const expiry = Date.parse(grant?.expires_at);
  if (!grant || grant.business_id !== state.businessId || grant.seed !== seed || grant.scope !== scopes.join(' ')
   || typeof grant.installation_id !== 'string' || !installationId.test(grant.installation_id)
   || id && grant.installation_id !== id || !mcpResource(grant.resource) || grant.token_type !== 'Bearer'
   || typeof grant.access_token !== 'string' || !/^[A-Za-z0-9._~+/-]+=*$/.test(grant.access_token)
   || !Number.isFinite(expiry) || expiry <= Date.now()) throw Error('Business returned invalid access for the paired app.');
  if (pinned && pinned.resource !== grant.resource) throw Error('The paired app’s MCP address changed. Restart this MCP server to use the new address.');
  pinned ??= { installation_id: grant.installation_id, resource: grant.resource };
  return grant;
 });

 async function exchange(method, params, notification = false) {
  const id = ++sequence;
  const body = JSON.stringify({ jsonrpc: '2.0', ...(!notification ? { id } : {}), method, params });
  return withMcpBearer(cache, async ({ resource, access_token: token }) => {
   let response;
   try {
    response = await fetch(resource, {
     method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
     headers: { ...mcpHeaders, 'content-type': 'application/json', authorization: `Bearer ${token}` }, body,
    });
   } catch { throw Error('Could not reach the paired app’s MCP door.'); }
   if (response.status === 401 || notification && response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) throw Object.assign(Error('The paired app refused its bearer (HTTP 401). Check pairing and owner verification in Business.'), { status: 401 });
    return null;
   }
   const invalid = () => Error(`The paired app returned an invalid MCP response (HTTP ${response.status}).`);
   let rpc;
   try {
    const text = await response.text();
    if (text.length > 2_000_000) throw Error();
    const received = JSON.parse(text);
    rpc = JSON.parse(commandMask([token]).text(JSON.stringify(received)));
   } catch { throw invalid(); }
   if (rpc?.jsonrpc !== '2.0' || rpc.id !== id) throw invalid();
   if (Object.hasOwn(rpc, 'error')) {
    if (Object.hasOwn(rpc, 'result') || !Number.isInteger(rpc.error?.code) || typeof rpc.error.message !== 'string') throw invalid();
   } else if (!response.ok || !Object.hasOwn(rpc, 'result')) throw invalid();
   return rpc;
  });
 }

 const { result } = await exchange('initialize', { protocolVersion: mcpProtocolVersion, capabilities: {}, clientInfo: { name: 'rer-business', version: '1.0.0' } });
 if (result?.protocolVersion !== mcpProtocolVersion || !result.serverInfo) throw Error('The paired app did not initialize its MCP door with the supported revision.');
 await exchange('notifications/initialized', {}, true);
 return { exchange, initialized: { serverInfo: result.serverInfo, instructions: result.instructions, capabilities: { tools: {} } } };
}
