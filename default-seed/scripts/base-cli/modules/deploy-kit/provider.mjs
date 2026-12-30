import { readChunk } from './cancellation.mjs';
import timers from 'node:timers/promises';
import { providerPages, providerListShape } from './pagination.mjs';
import { deleteR2Object } from './r2-object-transport.mjs';
import { isR2ObjectDelete } from './r2-objects.mjs';
import { recordDeployFailure, providerText } from './diagnostics.mjs';
import { D1_IMPORT_POLL_LIMIT, importD1, importUploadURL } from './d1-import.mjs';
import { importDiagnostic, importResponseText } from './d1-import-diagnostics.mjs';
import { assert, hexId, uuid } from './validation.mjs';
import { SLOWEST_UPLINK_KBPS, bodyBytes, sendLimitMs } from './upload-timeout.mjs';
import { credentialRefused, loginOf } from './cloudflare-login.mjs';
import { providerResponse, transportOutput, transportReason, transportClass } from './provider-transport.mjs';

// A gateway/server error can arrive after a write. An explicit API refusal cannot.
export const definiteProviderRefusal = error => error.status === 200 || error.status >= 400 && error.status < 500;

async function boundedBytes(response, limit, onReadError, prefix = false, signal) {
  assert(response.body, 'empty-response');
  const reader = response.body.getReader(); const chunks = []; let length = 0;
  try { while (true) {
    let chunk;
    // Only a failed stream read is transport failure; retain size/shape codes.
    try { chunk = await readChunk(reader,signal); } catch (cause) {
      if (prefix) { chunks.push(Buffer.from(` [response read failed: ${transportReason(cause)}]`)); break; }
      throw onReadError ? onReadError(cause) : cause;
    }
    const { done } = chunk; if (done) break;
    const value = prefix ? chunk.value.subarray(0,limit-length) : chunk.value;
    length += value.length; assert(length <= limit, 'response-too-large'); chunks.push(value);
    if (prefix && length >= limit) break;
  } }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
const boundedText = async (response, limit = 4 * 1024 * 1024, onReadError, prefix, signal) => (await boundedBytes(response, limit, onReadError, prefix, signal)).toString('utf8');
export async function boundedJSON(response, limit, signal) {
  try { return JSON.parse(await boundedText(response,limit,undefined,false,signal)); } catch (error) { if (error instanceof SyntaxError) throw new Error('malformed-response'); throw error; }
}
const redactValues = (text, values) => values.filter(Boolean).flatMap(value=>[value,encodeURIComponent(value),JSON.stringify(value).slice(1,-1)]).sort((a,b)=>b.length-a.length).reduce((value,secret)=>{
  value = value.split(secret).join('[REDACTED]');
  // A bounded response may end partway through a known credential. Withhold
  // that suffix too, before the shorter public excerpt is selected.
  const at = secret.length >= 8 ? value.lastIndexOf(secret.slice(0,8)) : -1;
  return at >= 0 && secret.startsWith(value.slice(at)) ? value.slice(0,at)+'[REDACTED]' : value;
},text);
/** Only this fixed origin and the explicitly selected account ever receive the token. */
export function cloudflare({ accountId, token, fetch: request = globalThis.fetch, objectDelete = deleteR2Object, timeoutMs = 30000, minUploadKBps = SLOWEST_UPLINK_KBPS, maxRequests = 500, removal = false, requestSignal = () => undefined, settleLists = false }) {
  assert(hexId(accountId), 'invalid-cloudflare-account-id');
  assert(Number.isFinite(minUploadKBps) && minUploadKBps > 0, 'invalid-upload-min-kbps');
  assert(typeof token === 'string' && token.trim() && !/[\r\n]/.test(token), 'invalid-cloudflare-api-token');
  // Capture an outer deadline once per operation, before transport retries.
  const deadlineSignal = (caller, read = false) => {
    const deadline = requestSignal(read);
    return caller && deadline ? AbortSignal.any([caller,deadline]) : caller ?? deadline;
  };
  let requests = 0;
  // The owner's own login can end and be renewed while this client works. Any other token is fixed.
  const login = loginOf(token), secrets = () => [accountId,...(login?.tokens() ?? [token])];
  async function authorized(exchange) {
    const used = login?.token ?? token, answer = await exchange(used);
    if (!login || !credentialRefused(answer.response.status,answer.output) || requests >= maxRequests || !await login.renew(used)) return answer;
    requests++;
    return exchange(login.token);
  }
  const migrationBudgets = new Set();
  function reserveRekeyRequests(pages) {
    assert(Number.isSafeInteger(pages) && pages >= 0 && Number.isSafeInteger(3 * pages + 8), 'invalid-provider-request-budget');
    // One read, one conditional write and one authenticated readback per page.
    maxRequests += 3 * pages + 8;
  }
  // Every client that applies migrations gets their allowance, rer's own deploy and a
  // seed's custom deploy hook alike: a first deploy of a long migration list finishes in one run.
  function reserveMigrationRequests(id, pending) {
    if (!Number.isFinite(maxRequests) || migrationBudgets.has(id)) return;
    assert(uuid(id) && Number.isSafeInteger(pending) && pending >= 0, 'invalid-provider-request-budget');
    // Each pending migration can claim, initialize, upload and ingest, then use
    // the bounded import poll protocol. Metadata and transport retries share the
    // original allowance. Reserve validated work only once per database/run.
    const limit = maxRequests + pending * (4 + D1_IMPORT_POLL_LIMIT);
    assert(Number.isSafeInteger(limit), 'invalid-provider-request-budget');
    migrationBudgets.add(id);
    maxRequests = limit;
  }
  // `zone` scope: the zone-level API (/zones/...), for a run site's zone lookup and redirect rule.
  async function rawEnvelope(path, { method = 'GET', body, assetToken, zone = false, signal: callerSignal, step, deadlineMs, onResponse, beforeRetry, readOnly = false } = {}) {
    assert(typeof path === 'string' && (isR2ObjectDelete(path, method) || /^\/[a-z0-9/_?=&.,%-]+$/i.test(path) && !path.includes('..') && !path.split('?')[0].includes('%')), 'invalid-provider-path');
    assert(!zone || /^\/zones(?:[/?]|$)/.test(path), 'invalid-provider-path');
    assert(++requests <= maxRequests, 'provider-request-budget');
    assert(!assetToken || path === '/workers/assets/upload?base64=true', 'invalid-asset-auth-target');
    // Asset-session credentials are discovered at runtime, outside the CLI env.
    // Preserve complete text for the CLI's remaining redaction before truncation.
    const redactCredentials = text => redactValues(text,[...secrets(),assetToken]);
    // D1 import text keeps Cloudflare's reason, never its signed upload destinations.
    const redactAuth = text => /\/r2\/buckets\/[^/]+\/(?:objects|jobs)(?:[/?]|$)/.test(path) ? '[R2 object details omitted]' : /\/d1\/database\/[^/]+\/import$/.test(path) ? redactCredentials(text).replace(/\bhttps?:\/\/\S+/gi,'[URL omitted]') : redactCredentials(text);
    const operation = `${method} ${path.split('?')[0].replace(/(\/r2\/buckets\/[^/]+\/objects)\/.*/, '$1/[object]')}`;
    const endpoint = redactCredentials(`https://api.cloudflare.com/client/v4${zone ? '' : '/accounts/[REDACTED]'}${operation.slice(method.length + 1)}`);
    // A send gets the base limit plus the time its bytes need at the slowest uplink tolerated.
    const sent = bodyBytes(body), sendMs = sendLimitMs(timeoutMs,sent,minUploadKBps);
    // A read waits as long again for its last try (provider-transport.mjs); a caller's deadline bounds all of them.
    const read = readOnly || method === 'GET';
    const started = performance.now(), limitMs = Math.max(1,Math.ceil(Math.min(read ? 2 * sendMs : sendMs,deadlineMs ?? Infinity)));
    const detail = (status, cause) => ({method,endpoint:endpoint.replace('https://api.cloudflare.com',''),status,elapsedMs:Math.round(performance.now()-started),timeoutMs:limitMs,cause,...(sent ? {bytes:sent,minUploadKBps} : {})});
    const failureStep = step ?? `${method} ${operation.slice(method.length + 1)}`;
    // Historical version content contains base64 for every Worker module.
    const responseLimit = method === 'GET' && /^\/workers\/workers\/[^/]+\/versions\/[^/?]+\?include=modules$/.test(path)
      ? 64 * 1024 * 1024 : undefined;
    const transportFailure = (cause, attempts, status = null) => {
      const error = new Error('provider-transport-failed');
      // Portable across vendored kit copies used by custom deploy hooks. Raw
      // network messages stay private until the CLI applies its redactor.
      error.providerTransport = {operation:redactCredentials(operation),endpoint,attempts,status,reason:transportReason(cause)};
      return recordDeployFailure(error,{step:failureStep,providerRequest:detail(status,transportClass(cause)),output:providerText(transportOutput(cause),redactAuth,Infinity)});
    };
    const r2Purge = method === 'POST' && /^\/r2\/buckets\/[^/]+\/jobs$/.test(path) && body?.jobType === 'prefixDelete' && body.prefix === '';
    const exchange = bearer => providerResponse({method,timeoutMs:Math.min(Math.ceil(sendMs),limitMs),totalMs:limitMs,callerSignal:deadlineSignal(callerSignal,read),removal,beforeRetry,readOnly,
      replayableAsset:method === 'POST' && (/^\/workers\/scripts\/[^/]+\/assets-upload-session$/.test(path) || path === '/workers/assets/upload?base64=true'),
      reserveRetry:() => requests < maxRequests && (++requests, true),failure:transportFailure,
      consume:(response,attempts,signal) => {
        onResponse?.({status:response.status,body:''});
        const failedRead = cause => transportFailure(signal.aborted ? signal.reason : cause,attempts,response.status);
        return onResponse && !response.ok ? importResponseText(response,failedRead,signal) : response.body ? boundedText(response,response.ok ? responseLimit : 64 * 1024,failedRead,!response.ok,signal) : '';
      },
      send:signal => isR2ObjectDelete(path, method) ? objectDelete(`/client/v4/accounts/${accountId}${path}`, {headers:{Authorization:`Bearer ${bearer}`},signal}) : request(zone ? `https://api.cloudflare.com/client/v4${path}` : `https://api.cloudflare.com/client/v4/accounts/${accountId}${path}`, {
      method, redirect: 'error', signal, headers: { Authorization: `Bearer ${assetToken ?? bearer}`, ...(body && !(body instanceof FormData) ? { 'Content-Type':'application/json' } : {}), ...(r2Purge ? {'cf-r2-data-catalog-check':'true'} : {}) },
      ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
    })});
    const {response,output = ''} = await (assetToken ? exchange() : authorized(exchange));
    onResponse?.({status:response.status, body:output});
    // A successful DELETE may have no response body (including HTTP 200).
    // Nonempty replies and all other methods still require the API envelope.
    if (method === 'DELETE' && response.ok && output === '') return { success: true, result: null };
    let payload;
    try { payload = JSON.parse(output); } catch { if (response.ok) throw new Error('malformed-response'); }
    if (!response.ok || payload?.success === false) {
      const error = new Error(response.ok ? 'provider-unsuccessful-or-malformed' : `provider-http-${response.status}`);
      error.status = response.status;
      // What Cloudflare refused, on the error itself so any caller (a custom hook
      // with its own copy of the kit too) can say it: the call, and Cloudflare's own
      // codes and messages, without credentials and bounded.
      const bounded = text => redactAuth(text).replace(/[\x00-\x1f\x7f-\x9f]+/g,' ').trim().slice(0,300);
      const said = (Array.isArray(payload?.errors) ? payload.errors : []).filter(x => Number.isSafeInteger(x?.code) || typeof x?.message === 'string').slice(0,3)
        .map(x => ({...(Number.isSafeInteger(x.code) ? {code:x.code} : {}),...(typeof x.message === 'string' ? {message:bounded(x.message)} : {})}));
      // A Business that lends its hosting account answers beside Cloudflare's envelope, with a code and a reason of its own.
      if (typeof payload?.code === 'string' && /^[a-z][a-z0-9_]{0,80}$/.test(payload.code) && typeof payload.error === 'string') error.businessRefusal = {code:payload.code,message:bounded(payload.error)};
      error.providerRefusal = {operation:redactCredentials(operation),errors:said.length || payload !== undefined || !output.trim() ? said : [{message:bounded(output.trim().split('\n')[0])}]};
      throw recordDeployFailure(error,{step:failureStep,providerRequest:detail(response.status,'HTTP refusal'),providerCodes:(Array.isArray(payload?.errors) ? payload.errors : []).filter(x => Number.isSafeInteger(x?.code)).map(x=>x.code).slice(0,8),
        output:providerText(/^\/d1\/database\//.test(path) && Array.isArray(payload?.errors) ? payload.errors.filter(x=>typeof x?.message==='string').map(x=>x.message).join('\n') : output,redactAuth,Infinity)});
    }
    assert(payload?.success === true && Object.hasOwn(payload,'result') && (!payload.errors || Array.isArray(payload.errors) && !payload.errors.length), 'provider-unsuccessful-or-malformed');
    if (/^\/d1\/database\/[^/]+\/query$/.test(path) && Array.isArray(payload.result)) {
      const failed = payload.result.filter(row => row?.success === false);
      if (failed.length) {
        // D1 can fail inside a successful HTTP/API envelope. Read only typed
        // error fields; query results and metadata are never diagnostic output.
        const errors = failed.flatMap(row => [typeof row.error === 'string' ? {message:row.error} : row.error, ...(Array.isArray(row.errors) ? row.errors : [])]);
        const error = new Error('d1-query-failed');
        error.providerRefusal = {operation:redactCredentials(operation),errors:errors.filter(item => Number.isSafeInteger(item?.code) || typeof item?.message === 'string').map(item => ({code:item.code,message:typeof item.message === 'string' ? redactAuth(item.message).slice(0,300) : undefined})).slice(0,3)};
        throw recordDeployFailure(error,{providerCodes:errors.filter(error=>Number.isSafeInteger(error?.code)).map(error=>error.code).slice(0,8),
          output:redactAuth(errors.filter(error=>typeof error?.message==='string').map(error=>error.message).join('\n'))});
      }
    }
    return payload;
  }
  async function envelope(path, options = {}) {
    try { return await rawEnvelope(path,options); }
    catch (error) {
      error.providerCall ??= {operation:`${options.method ?? 'GET'} ${path.split('?')[0].replace(/(\/r2\/buckets\/[^/]+\/objects)\/.*/, '$1/[object]')}`,reason:error.message};
      throw error;
    }
  }
  async function collectOnce(path, options) {
    let result, rows = [];
    for await (const page of providerPages(envelope, path, options)) {
      result ??= page.data.result;
      rows.push(...page.rows);
      assert(rows.length <= 10000, 'provider-list-too-large');
    }
    return options?.field ? {...result,[options.field]:rows} : rows;
  }
  // Site deploy opts in here: both request/zoneRequest and list must discard
  // every page of an inconsistent snapshot. Only this read is replayed; owner
  // and teardown callers retain their existing settling policies and defaults.
  async function collect(path, options) {
    if (!settleLists) return collectOnce(path, options);
    const signal = deadlineSignal(options?.signal);
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      try { return await collectOnce(path, options); }
      catch (error) {
        if (attempt === 3 || !['provider-partial-list','provider-pagination-changed'].includes(error.message)) throw error;
        await timers.setTimeout(20000, undefined, {signal});
      }
    }
  }
  async function list(path, options = {}) {
    const shape = {...providerListShape(path),...options};
    const result = await collect(path,shape);
    return shape.field ? result[shape.field] : result;
  }
  async function requestResult(path, options = {}) {
    const shape = (!options.method || options.method === 'GET') && providerListShape(path);
    return shape ? collect(path,{...shape,zone:options.zone,signal:options.signal}) : (await envelope(path,options)).result;
  }
  /** A Worker version's own modules, as Cloudflare keeps them: multipart parts and the entry module's name. */
  async function workerContent(worker, versionId) {
    assert(/^[a-z0-9-]{1,63}$/.test(worker) && /^[0-9a-f-]{36}$/.test(versionId), 'invalid-provider-path');
    assert(++requests <= maxRequests, 'provider-request-budget');
    const operation = 'GET /workers/scripts/[worker]/content/v2';
    const endpoint = '/client/v4/accounts/[REDACTED]/workers/scripts/[worker]/content/v2', started = performance.now();
    const retain = (error,status,cause,output) => recordDeployFailure(error,{step:'reading Worker content',
      providerRequest:{method:'GET',endpoint,status,elapsedMs:Math.round(performance.now()-started),timeoutMs:2 * timeoutMs,cause},
      output:providerText(output,text => redactValues(text,secrets()),Infinity)});
    const failure = (cause,attempts,status = null) => {
      const reason = transportReason(cause);
      return retain(Object.assign(new Error('provider-transport-failed'),{providerTransport:{operation,endpoint,attempts,status,reason}}),status,transportClass(cause),transportOutput(cause));
    };
    const {response,output} = await authorized(bearer => providerResponse({method:'GET',timeoutMs,callerSignal:deadlineSignal(undefined,true),reserveRetry:() => requests < maxRequests && (++requests, true),
      send:signal => request(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${worker}/content/v2?version=${versionId}`, {method:'GET',redirect:'error',signal,headers:{Authorization:`Bearer ${bearer}`}}),
      consume:(response,attempts,signal) => response.body ? boundedBytes(response,response.ok ? 64 * 1024 * 1024 : 64 * 1024,cause => failure(signal.aborted ? signal.reason : cause,attempts,response.status),!response.ok,signal) : Buffer.alloc(0),failure}));
    if (!response.ok) throw retain(Object.assign(new Error(`provider-http-${response.status}`), {status:response.status}),response.status,'HTTP refusal',output.toString('utf8'));
    const type = response.headers.get('content-type') ?? '', entry = response.headers.get('cf-entrypoint');
    assert(type.startsWith('multipart/form-data') && typeof entry === 'string' && entry, 'invalid-worker-content');
    const parts = await new Response(output, {headers:{'content-type':type}}).formData();
    assert(parts.has(entry), 'invalid-worker-content');
    return {parts, entry};
  }
  async function upload(url, bytes, etag) {
    const destination = importUploadURL(url);
    assert(++requests <= maxRequests, 'provider-request-budget');
    const redact = text => redactValues(text,[...secrets(),destination]);
    const failure = (cause, attempts, status = null) => recordDeployFailure(importDiagnostic(Object.assign(new Error('d1-import-upload-transport-failed'),
      {providerTransport:{operation:'PUT D1 import upload',endpoint:'https://[REDACTED].r2.cloudflarestorage.com/[D1 import upload]',attempts,status,reason:transportReason(cause)}}),
      {step:'upload',status,redact,cause}), {});
    const {response,output = ''} = await providerResponse({method:'PUT',timeoutMs:sendLimitMs(timeoutMs,bytes.length,minUploadKBps),callerSignal:deadlineSignal(),
      reserveRetry:() => requests < maxRequests && (++requests, true),
      send:signal => request(destination, { method:'PUT', redirect:'error', signal, body:bytes }),
      failure,
      consume:async (response, attempts, signal) => {
        if (response.status === 200) { await response.body?.cancel().catch(() => {}); return ''; }
        return importResponseText(response,cause => failure(cause,attempts,response.status),signal);
      },
    });
    let payload; try { payload = JSON.parse(output); } catch { /* R2 may return plain text or XML. */ }
    const fail = code => recordDeployFailure(importDiagnostic(new Error(code),{step:'upload',status:response.status,body:output,payload,redact}), {});
    if (response.status !== 200) throw fail('d1-import-upload-failed');
    if (response.headers.get('etag')?.replace(/^"|"$/g, '') !== etag) throw fail('d1-import-upload-etag-mismatch');
  }
  return { accountId, envelope, list, reserveMigrationRequests, reserveRekeyRequests, importSql(id, sql) { return importD1({envelope,upload,redact:text => redactValues(text,secrets())}, id, sql); }, request:requestResult, workerContent,
    zoneRequest(path, options = {}) { return requestResult(path, { ...options, zone: true }); } };
}
