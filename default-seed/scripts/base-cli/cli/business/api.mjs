import { setTimeout as delay } from 'node:timers/promises';
import { redact, unconfirmed } from './errors.mjs';
import { appAddress } from '../app-address.mjs';
import { refusalView, serverSaid } from './refusal.mjs';
import { replyProblem } from './call-input.mjs';

export function originUrl(value = appAddress) {
 let url;
 try { url = new URL(value); } catch { throw Error('Business origin must be an HTTPS origin.'); }
 const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
 if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
  throw Error('Business origin must be an HTTPS origin (HTTP is allowed only on loopback).');
 }
 return url.origin;
}

// The server's own reason travels with its status: platform errors answer
// {error, requestId}. It is shown as one bounded line of text, never as markup.
export class ApiError extends Error {
 constructor(status, reason = null, requestId = null, code = null, { state, link, deviceUnauthorized = false, responseComplete = true } = {}) {
  const said = serverSaid(reason);
  const reference = requestId ? ` Reference ${requestId}.` : '';
  const refused = responseComplete && status >= 400 && status < 500 && status !== 408;
  const diagnostic = !responseComplete ? `Incomplete Business response (HTTP ${status}).`
   : !refused ? `Business request failed (HTTP ${status}).`
   : deviceUnauthorized ? 'Business pairing was revoked or expired. Reconnect in your browser.'
   : `Business server refused the request (HTTP ${status}).`;
  super(diagnostic + said + reference);
  this.responseComplete = responseComplete;
  this.definiteRefusal = refused;
  if (!refused) unconfirmed(this);
  this.status = status; this.reason = reason; this.requestId = requestId; this.code = code;
  this.state = state; this.link = link; this.deviceUnauthorized = deviceUnauthorized && refused;
 }
}

async function refusal(response, quiet, detail, deviceUnauthorized) {
 let text;
 // Parse a bounded envelope before selecting prose; never print a truncated
 // JSON object as plain text, where credential fields could become the reason.
 try { text = (await response.text()).slice(0, 65_536); } catch { /* The status alone is the reason. */ }
 let body = null;
 try { body = JSON.parse(text); } catch { /* A plain-text reason is used as it is. */ }
 const view = refusalView(body ?? (/^\s*[<\[{]/.test(text) ? null : text), 300);
 const line = view.line;
 const reason = view.sentence;
 const requestId = body && typeof body === 'object' && typeof body.requestId === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(body.requestId) ? line(body.requestId) : null;
 const code = typeof body?.code === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(body.code) ? body.code : null;
 // Quiet exchanges still retain safe prose; request references and ancillary
 // fields remain suppressed on credential and pairing routes.
 const error = new ApiError(response.status, reason, quiet ? null : requestId, code,
  { deviceUnauthorized, responseComplete: text !== undefined,
   ...(!quiet && { state: body?.state === 'waiting_for_owner' ? body.state : undefined, link: line(body?.link) }) });
 // Only the fields the caller picks and bounds travel with the error, never the body itself.
 if (detail && body && typeof body === 'object' && !Array.isArray(body)) error.detail = detail(body);
 return error;
}

// A transport error can happen on either side of the server committing a change.
export const exitUnreachable = 69;
const network = {
 ECONNREFUSED: 'the connection was refused',
 ENOTFOUND: 'its name did not resolve',
 EAI_AGAIN: 'its name did not resolve',
 EPERM: 'the connection was not permitted',
 EACCES: 'the connection was not permitted',
 ECONNRESET: 'the connection was reset',
 ETIMEDOUT: 'the connection timed out',
 EHOSTUNREACH: 'the host is unreachable',
 ENETUNREACH: 'the network is unreachable',
};
function transportFailure(origin, error, signal) {
 if (signal?.aborted) {
  if (signal.reason?.name === 'TimeoutError') return unconfirmed('The Business operation timed out.');
  return signal.reason;
 }
 const raw = error?.cause?.code ?? error?.cause?.errors?.[0]?.code ?? error?.code;
 const code = typeof raw === 'string' && /^[A-Z0-9_]{1,64}$/.test(raw) ? raw : null;
 const cause = error?.name === 'TimeoutError' ? 'the reply timed out'
  : network[code] ? `${network[code]} (${code})` : code ? `the request failed (${code})` : 'the request failed';
 const failure = unconfirmed(redact(`No complete reply from ${origin} because ${cause}. Check connectivity and sandbox access.`));
 return Object.assign(failure, { unreachable: true, exitCode: exitUnreachable });
}

export class Api {
 constructor(origin, credential, { onDeviceUnauthorized } = {}) {
  this.origin = originUrl(origin); this.credential = credential; this.onDeviceUnauthorized = onDeviceUnauthorized;
 }
 async mintToken(audience, { taskId, signal } = {}) {
  const result = await this.post('/api/business/executors/token', { audience, ...(taskId ? { task_id: identifier(taskId) } : {}) }, { signal });
  const maximum = 86_400;
  if (typeof result?.access_token !== 'string' || !result.access_token.startsWith('bz_task_') || result.token_type !== 'Bearer'
   || result.audience !== `${this.origin}/api/business/${audience}` || result.task_id !== (taskId ?? null)
   || !Number.isInteger(result.expires_in) || result.expires_in < 1 || result.expires_in > maximum
   || !Number.isFinite(Date.parse(result.expires_at)) || Date.parse(result.expires_at) <= Date.now()) throw unconfirmed('Business server returned an invalid scoped bearer.');
  return result;
 }
 async post(path, body, { token = this.credential, signal, timeout = 30_000, headers = {}, withStatus = false, quiet = false, detail } = {}) {
  return this.request('POST', path, body, { token, signal, timeout, headers, withStatus, quiet, detail });
 }
 async get(path, { signal } = {}) { return this.request('GET', path, undefined, { signal }); }
 async delete(path) { return this.request('DELETE', path); }
 async request(method, path, body, { token = this.credential, signal, timeout = 30_000, headers = {}, withStatus = false, quiet = false, detail } = {}) {
  if (!path.startsWith('/api/business/') || path.includes('..') || path.includes('?') || path.includes('#')) throw Error('Invalid Business route.');
  const payload = body === undefined ? {} : { body: JSON.stringify(body) };
  let response;
  try {
   response = await fetch(this.origin + path, {
    method, redirect: 'error',
    headers: { ...headers, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...payload, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
   });
  } catch (error) { throw transportFailure(this.origin, error, signal); }
  if (!response.ok) {
   const deviceUnauthorized = response.status === 401 && Boolean(this.credential) && token === this.credential;
   const error = await refusal(response, quiet, detail, deviceUnauthorized);
   if (error.deviceUnauthorized) await this.onDeviceUnauthorized?.();
   throw error;
  }
  // Successful bodies are untrusted: callers validate them and print only fields they template.
  if (response.status === 202 && response.headers.get('content-length') === '0' || response.status === 204) return null;
  // A connection can also break after headers arrive. Keep malformed JSON
  // distinct from a transport failure while reading the body.
  let text;
  try { text = await response.text(); }
  catch (error) { throw transportFailure(this.origin, error, signal); }
  if (!text) return null;
  if (text.length > 2_000_000) throw unconfirmed('Business response exceeded the limit.');
  let result;
  try { result = JSON.parse(text); } catch { throw unconfirmed('Business server returned an invalid response.'); }
  const wrapped = result && Object.hasOwn(result, 'data');
  const value = wrapped ? result.data : result;
  if (path === '/api/business/mcp' && body?.id !== undefined) {
   // A wrapper may carry metadata, but an outer JSON-RPC reply competes
   // with the reply in data. Neither can establish the outcome.
   if (wrapped && result.jsonrpc === '2.0' && Object.hasOwn(result, 'id')
    && (Object.hasOwn(result, 'result') || Object.hasOwn(result, 'error')))
    throw unconfirmed('Business returned an ambiguous MCP reply.');
   const problem = replyProblem(text, result, value, body.method);
   if (problem === 'id') throw unconfirmed('Business returned an invalid or mismatched MCP reply.');
   if (problem === 'code') throw unconfirmed('Business returned an invalid MCP error.');
   if (problem === 'number') throw unconfirmed('Business returned a tool result with a JSON number that would lose precision.');
   if (problem === 'duplicate') throw unconfirmed('Business returned an MCP reply with a duplicate JSON field.');
  }
  return withStatus ? { status: response.status, body: value } : value;
 }
}

export async function pause(milliseconds, signal) {
 await delay(milliseconds, undefined, { signal });
}

export function identifier(value) {
 if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,399}$/.test(value)) throw Error('Business server returned an invalid identifier.');
 return value;
}
export const taskPath = (id, action) => `/api/business/tasks/${encodeURIComponent(identifier(id))}/${action}`;
