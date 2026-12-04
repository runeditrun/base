import { originUrl } from './api.mjs';

export const seedName = /^[a-z0-9][a-z0-9-]{0,63}$/;
const installationId = /^[a-z0-9][a-z0-9_.:-]{0,199}$/i;
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const scopeName = /^[\x21\x23-\x5b\x5d-\x7e]{1,128}$/;

export function appMcpOptions(args) {
 if (!Array.isArray(args) || args.length > 68 || !args.every(arg => typeof arg === 'string')) return null;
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

function mcpResource(value) {
 try { return value === originUrl(new URL(value).origin) + '/mcp'; } catch { return false; }
}

function metadata(value, businessId, args) {
 const scopes = args?.scopes;
 const hasConsentExpiry = value != null && Object.hasOwn(value, 'consent_expires_at');
 const consentExpiresAt = value?.consent_expires_at;
 if (value?.status !== 'broker_required' || value.business_id !== businessId
  || typeof args?.seed !== 'string' || !seedName.test(args.seed) || value.seed !== args.seed
  || typeof value.installation_id !== 'string' || !installationId.test(value.installation_id)
  || args.installation_id !== undefined && args.installation_id !== value.installation_id
  || !Array.isArray(scopes) || !scopes.length || scopes.length > 32 || new Set(scopes).size !== scopes.length
  || !scopes.every(s => typeof s === 'string' && scopeName.test(s))
  || !Array.isArray(value.scopes) || value.scopes.length !== scopes.length || !scopes.every((s, i) => value.scopes[i] === s)
  || !mcpResource(value.resource) || typeof value.consent_id !== 'string' || !uuid.test(value.consent_id)
  || hasConsentExpiry && (typeof consentExpiresAt !== 'string' || !(Date.parse(consentExpiresAt) > Date.now())
   || new Date(consentExpiresAt).toISOString() !== consentExpiresAt)) throw Error('Business returned invalid access metadata for the paired app.');
 return { status: 'broker_required', business_id: businessId, seed: args.seed, installation_id: value.installation_id,
  resource: value.resource, scopes, consent_id: value.consent_id, ...(hasConsentExpiry ? { consent_expires_at: consentExpiresAt } : {}) };
}

const readinessReasons = new Set([
 'ambiguous-target-installation', 'no-linked-installation', 'owner-not-claimed', 'import-door-off', 'owner-not-configured',
 'owner-claim-keys-unconfigured', 'installation-import-origin-unavailable', 'installation-owner-claim-unconfigured',
 'door-trust-keys-stale', 'self-host-destination-unavailable', 'self-host-destination-stale', 'self-host-authority-unavailable',
]);

// Rebuild both representations, including refusals. Never forward issuer text, _meta or the raw tool result.
export function publicAppAccess(response, businessId, args) {
 const isError = Boolean(response.error || response.result?.isError);
 let structuredContent;
 if (isError) {
  const detail = response.error?.data ?? response.result?.structuredContent;
  const code = ['app_consent_required', 'seed_token_unavailable', 'app_target_unavailable'].includes(detail?.code) ? detail.code : 'access_refused';
  structuredContent = { code, ...(code === 'seed_token_unavailable' && readinessReasons.has(detail?.reason) ? { reason: detail.reason } : {}) };
 } else {
  structuredContent = metadata(response.result?.structuredContent, businessId, args);
 }
 return { jsonrpc: '2.0', id: response.id, result: { isError, structuredContent, content: [{ type: 'text', text: JSON.stringify(structuredContent) }] } };
}

// MCP tools can wrap a route body in structuredContent, text content, or error data.
export function containsAccessToken(value) {
 if (typeof value === 'string') return /"access_token"\s*:/.test(value);
 if (!value || typeof value !== 'object') return false;
 return Object.hasOwn(value, 'access_token') || Object.values(value).some(containsAccessToken);
}
