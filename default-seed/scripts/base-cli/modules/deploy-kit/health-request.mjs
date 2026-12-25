import { pause, combinedSignal, readChunk } from './cancellation.mjs';
import { StringDecoder } from 'node:string_decoder';
import { assert } from './validation.mjs';

// Do not flush an incomplete final character: a replacement would corrupt a
// truncated credential prefix before the caller can redact it.
const decodePrefix = bytes => new StringDecoder('utf8').write(bytes.subarray(0,256));

async function bodyPrefix(response, signal) {
  if (!response.body) return {body:'',complete:true};
  const reader = response.body.getReader(); let bytes = Buffer.alloc(0), complete = false;
  try {
    while (bytes.length < 256) {
      const {done,value} = await readChunk(reader,signal);
      if (done) { complete = true; break; }
      bytes = Buffer.concat([bytes,value.subarray(0,256-bytes.length)]);
    }
  } catch { /* HTTP status remains authoritative if its diagnostic body breaks. */ }
  finally { await reader.cancel().catch(() => {}); }
  return {body:decodePrefix(bytes),complete};
}

/** One credential-free, bounded request. Retain only bounded response evidence. */
/** `expected` holds the deploy identity fields the caller knows; each must match. */
export async function healthRequest({origin, expected, request, timeoutMs, offsetMs, retryIdentityMismatch = false, signal}) {
  const attempt = {offsetMs,status:null,cfRay:null,contentType:null,body:'',errorClass:null};
  signal?.throwIfAborted();
  const requestAbort = combinedSignal(signal,AbortSignal.timeout(timeoutMs));
  let response;
  try {
    response = await request(`${origin}/health`, {redirect:'manual',signal:requestAbort,headers:{'Cache-Control':'no-cache','Accept':'application/json'}});
  } catch {
    signal?.throwIfAborted();
    attempt.errorClass = 'health-transport-failed';
    return {attempt,transient:true};
  }
  attempt.status = response.status;
  attempt.cfRay = response.headers.get('cf-ray')?.slice(0,256) ?? null;
  attempt.contentType = response.headers.get('content-type')?.slice(0,256) ?? null;
  if (response.status !== 200 || response.redirected) {
    const prefix = await bodyPrefix(response,requestAbort);
    signal?.throwIfAborted();
    attempt.body = prefix.body;
    attempt.errorClass = 'health-http-failed';
    return {attempt,routePropagation:!response.redirected && response.status === 404 && prefix.complete && prefix.body.trim() === 'error code: 1042',transient:!response.redirected && (response.status === 404 || response.status >= 500 && response.status <= 599)};
  }
  let bytes = Buffer.alloc(0);
  try {
    assert(response.body,'empty-response');
    const reader = response.body.getReader();
    try {
      while (true) {
        const {done,value} = await readChunk(reader,requestAbort);
        if (done) break;
        bytes = Buffer.concat([bytes, value]);
        attempt.body = decodePrefix(bytes);
        assert(bytes.length <= 65536,'response-too-large');
      }
    } finally { await reader.cancel().catch(() => {}); }
  } catch (error) {
    signal?.throwIfAborted();
    attempt.errorClass = ['response-too-large','empty-response'].includes(error.message) ? error.message : 'health-transport-failed';
    // A redirect or permanent status can never become retryable via body IO.
    return {attempt,transient:attempt.errorClass === 'health-transport-failed' && (response.status === 200 || response.status === 404 || response.status >= 500 && response.status <= 599)};
  }
  let body;
  try { body = JSON.parse(bytes.toString('utf8')); }
  catch { attempt.errorClass = 'malformed-response'; return {attempt,transient:false}; }
  if (body?.ok !== true || Object.entries(expected).some(([key, value]) => body.deployment?.[key] !== value)) {
    attempt.errorClass = 'health-identity-mismatch';
    // Right after an upload the edge can still answer from another version: that
    // settles within the bound. Final source observation also waits out healthy
    // identity mismatches; other callers reject a wrong identity from the
    // expected version at once.
    const key = expected.versionId ? 'versionId' : 'sourceSha';
    const other = body?.ok === true && typeof body.deployment?.[key] === 'string' && body.deployment[key] !== expected[key];
    return {attempt,transient:other || retryIdentityMismatch && body?.ok === true};
  }
  return {attempt,transient:false};
}

/** A secret change or a hook's upload makes a new Worker version. workers.dev serves it within 90 s, but a custom
 * domain's edge can answer for the previous version for 1-2 min (Lamp's lamp.chargedesk.com after setup-token
 * retirement), so a custom-domain origin gets 3 min. Loopback origins are local test servers and keep 90 s. */
export const MAX_HEALTH_MS = 180000;
export function edgeRollMs(origin) {
  const host = URL.canParse(origin) ? new URL(origin).hostname : '';
  const local = host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
  return !host || local || host.endsWith('.workers.dev') ? 90000 : MAX_HEALTH_MS;
}

/** The first Worker at a workers.dev address: its name, certificate and route take from seconds to a few minutes to
 * reach every edge. Until then a request finds no server, or Cloudflare's own 404. */
export const NEW_NAME_MS = 300000;
/** Whether an installation's address is still new: no health check has passed there yet, or the first did less than
 * NEW_NAME_MS ago, when other edges can still miss it. A record without `addressAnsweredAt` tells by its receipts. */
export function newAddress(state, now = Date.now()) {
  if (state.addressAnsweredAt) return now - Date.parse(state.addressAnsweredAt) < NEW_NAME_MS;
  return [state.receipt, state.receipt?.previous].filter(Boolean).every(receipt => receipt.health?.ok === false);
}
export const workersDev = origin => URL.canParse(origin) && new URL(origin).protocol === 'https:' && new URL(origin).hostname.endsWith('.workers.dev');

/** Retries are spaced 1 s, doubling to a 10 s cap, never closer than the 2 s poll
 * interval of the standalone readiness window: 2, 2, 4, 8, 10, 10 ... seconds. */
const MIN_DELAY_MS = 2000, MAX_DELAY_MS = 10000;

/** The total bound includes requests, body reads and backoff; no request starts at the deadline.
 * Only a transient outcome is retried. Every attempt is recorded, in order, whatever the end.
 * `newName` (an address that is still new) waits for its workers.dev name first, within its own bound; the
 * application's bound starts at the name's first answer. `onWaiting(host, last)` hears of that wait. */
export async function waitHealth({origin,receipt,versionId,expected={sourceSha:receipt.source.sha,fingerprint:receipt.fingerprint,versionId},request,timeoutMs=30000,totalMs=edgeRollMs(origin),clock=()=>performance.now(),sleep,signal,onAttempt=()=>{},onWaiting=()=>{},single=false,freshUpload=false,newName=false,window,retryIdentityMismatch=false}) {
  assert(Number.isFinite(totalMs) && totalMs > 0 && totalMs <= MAX_HEALTH_MS && Number.isFinite(timeoutMs) && timeoutMs > 0,'invalid-health-bound');
  const start = clock(); const attempts = []; let delay = 1000, scheduled, counted = start;
  let naming = Boolean(newName && window && workersDev(origin));
  if (naming) { window.hold(NEW_NAME_MS); single = false; }
  const remainingMs = () => naming ? window.remaining() : Math.min(totalMs - (clock()-counted), window?.remaining() ?? Infinity);
  while (true) {
    signal?.throwIfAborted();
    const remaining = remainingMs();
    if (remaining <= 0) break;
    const result = await healthRequest({origin,expected,request,timeoutMs:Math.max(1,Math.ceil(Math.min(timeoutMs,remaining))),offsetMs:Math.round(clock()-start),retryIdentityMismatch,signal});
    attempts.push(result.attempt); await onAttempt(result.attempt,attempts);
    if (window?.conditions) window.conditions.health = result.attempt.status === null ? 'no answer' : `HTTP ${result.attempt.status}${result.attempt.status === 200 && result.attempt.errorClass ? `, ${result.attempt.errorClass}` : ''}`;
    signal?.throwIfAborted();
    if (naming) {
      naming = result.attempt.status === null || result.attempt.status === 404;
      if (naming) await onWaiting(new URL(origin).hostname, window.conditions.health);
      else { window.release(); counted = clock(); if (attempts.length > 1) await onWaiting(null); }
    }
    // Body delivery and the observation callback can beat a delayed abort
    // timer. Neither a fresh wait nor an upload window can accept a late 200.
    if (!result.attempt.errorClass) {
      if (remainingMs() <= 0) break;
      return {ok:true,versionId,attempts};
    }
    // A newly uploaded workers.dev route can briefly disappear even after its
    // first healthy answer. Only the observed edge 1042 response gets this exception.
    const routePropagation = freshUpload && workersDev(origin) && result.routePropagation;
    if (!result.transient || single && result.attempt.errorClass !== 'health-identity-mismatch' && !routePropagation) break;
    const rest = remainingMs();
    if (rest <= 0 || window?.active && rest <= MIN_DELAY_MS) break;
    // Make room for an early answer and authenticated readback without
    // giving up the ordinary late poll if the edge is still propagating.
    // The extra request and its body consume the same activation window.
    let backoff = Math.max(delay, MIN_DELAY_MS);
    if (window?.active && !single && !naming) {
      if (scheduled !== undefined) {
        backoff = Math.max(MIN_DELAY_MS, scheduled - clock());
        scheduled = undefined;
      } else {
        const early = Math.max(MIN_DELAY_MS, rest - MIN_DELAY_MS - 5000);
        if (early + MIN_DELAY_MS <= backoff) {
          scheduled = clock() + backoff;
          backoff = early;
        }
      }
    }
    await pause(Math.min(backoff,rest),signal,sleep); delay = Math.min(delay*2,MAX_DELAY_MS);
  }
  const last = attempts.at(-1);
  const error = new Error(`${last?.errorClass ?? 'health-timeout'}-last-status-${last?.status ?? 'transport'}`);
  error.attempts = attempts; error.status = last?.status ?? null;
  throw error;
}
