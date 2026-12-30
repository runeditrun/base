import { setTimeout as pause } from 'node:timers/promises';

// A missing HTTP status does not prove that a write never reached Cloudflare.
// Only these connection-establishment failures make replaying a write safe.
const UNSENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);
function unsent(error, seen = new Set()) {
  if (!error || seen.has(error) || seen.size >= 8) return false;
  seen.add(error);
  if (Array.isArray(error.errors)) return error.errors.length > 0 && error.errors.every(cause => unsent(cause, seen));
  if (typeof error.code === 'string') return UNSENT.has(error.code);
  return unsent(error.cause, seen);
}

// How long a busy answer asks to be left alone: whole seconds or an HTTP date.
// No header, or one that says neither, leaves the ordinary pause.
function retryAfterMs(response) {
  const value = response.headers?.get('retry-after')?.trim();
  if (!value) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isNaN(ms) ? 0 : Math.max(0,ms);
}

/** Scoped safe replays share the original deadline and request budget. A read (`readOnly`: one sent as a POST)
 * waits half of `timeoutMs` for an answer, twice, and then the rest of `totalMs`, by default as long again. */
export async function providerResponse({send, method, timeoutMs, totalMs, callerSignal, reserveRetry, failure, removal = false, replayableAsset = false, readOnly = false, consume, beforeRetry}) {
  const read = readOnly || method === 'GET' || method === 'HEAD';
  totalMs ??= read ? 2 * timeoutMs : timeoutMs;
  const timeout = AbortSignal.timeout(totalMs);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
  const removalReplay = removal && ['GET','DELETE'].includes(method);
  const maxAttempts = removalReplay ? 3 : 2;
  const deadline = performance.now() + totalMs;
  let refused;
  for (let attempt = 1; ; attempt++) {
    // Revalidate a resource addressed by name before replaying a write. A refusal
    // from the check must escape as-is, without being treated as a transport error.
    if (attempt > 1) await beforeRetry?.(signal);
    // Leave time for the next read when this one times out. Caller deadlines
    // remain authoritative and are never reset by a retry.
    const early = read && attempt < 3 ? new AbortController() : undefined;
    const timer = early ? setTimeout(() => early.abort(new DOMException('Provider read timed out','TimeoutError')), Math.max(1, Math.ceil(timeoutMs / 2))) : undefined;
    timer?.unref();
    const attemptSignal = early ? AbortSignal.any([signal, early.signal]) : signal;
    let readingBody = false, response;
    try {
      attemptSignal.throwIfAborted();
      response = await send(attemptSignal);
      attemptSignal.throwIfAborted();
      clearTimeout(timer);
      // A retried delete can observe the first attempt's committed deletion.
      if (removalReplay && method === 'DELETE' && attempt > 1 && response.status === 404) {
        void response.body?.cancel().catch(() => {});
        return {response:new Response(null,{status:204}),attempts:attempt};
      }
      // Only a read is asked again because Cloudflare was busy: a refused write may have
      // been applied. A Retry-After beyond this call's own deadline ends it at once.
      const serverError = response.status >= 500 && response.status <= 599;
      const busy = read ? serverError || response.status === 429 : (removalReplay || replayableAsset) && serverError;
      if (busy && (read && !removalReplay ? !refused && attempt < 3 : attempt < maxAttempts) && !signal.aborted) {
        const wait = Math.max(250 * 2 ** (attempt - 1),read ? retryAfterMs(response) : 0);
        if ((!read || wait < deadline - performance.now()) && reserveRetry()) {
          void response.body?.cancel().catch(() => {});
          refused = response;
          await pause(wait,undefined,{signal});
          continue;
        }
      }
      readingBody = true;
      const output = consume ? await consume(response,attempt,attemptSignal) : undefined;
      return {response,attempts:attempt,output};
    }
    catch (cause) {
      // A received HTTP refusal remains an HTTP refusal if the shared deadline
      // expires while preparing its existing safe replay, or during a repeated read.
      const refusal = response ?? (read ? refused : undefined);
      if (refusal && !refusal.ok && signal.aborted) return {response:refusal,attempts:attempt,output:'[response retry deadline expired]'};
      const bodyReset = readingBody && replayableAsset && cause.message === 'provider-transport-failed';
      if (attempt < (read ? 3 : 2) && !signal.aborted && (bodyReset || !readingBody && (read || replayableAsset || unsent(cause))) && reserveRetry()) continue;
      if (readingBody) throw cause;
      throw failure(timeout.aborted ? timeout.reason : cause, attempt);
    }
    // Body consumption and scoped asset replays keep the total deadline.
    finally { clearTimeout(timer); }
  }
}

export function transportOutput(error) {
  const lines = [], seen = new Set();
  for (let cause = error; cause && !seen.has(cause) && seen.size < 4; cause = cause.cause) {
    seen.add(cause);
    lines.push([typeof cause.code === 'string' ? cause.code : '', typeof cause.message === 'string' ? cause.message : ''].filter(Boolean).join(': '));
  }
  // Network errors can echo signed URLs. Keep their destination, never URL
  // credentials, query parameters or fragments, before later secret redaction.
  return lines.filter(Boolean).join('\n').replace(/\bhttps?:\/\/[^\s<>"']+/gi, value => {
    try { const url = new URL(value); url.username = ''; url.password = ''; url.search = ''; url.hash = ''; return url.href; }
    catch { return '[URL omitted]'; }
  });
}

export function transportReason(error) {
  const seen = new Set();
  for (let cause = error; cause && !seen.has(cause) && seen.size < 4; cause = cause.cause) {
    seen.add(cause);
    if (typeof cause.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(cause.code)) return cause.code;
    if (cause.name === 'TimeoutError' || cause.name === 'AbortError') return cause.name;
  }
  return 'network error';
}

/** Structural classes only; raw network messages stay behind the redactor. */
export function transportClass(error) {
  const reason = transportReason(error);
  if (reason === 'TimeoutError') return 'timeout';
  if (reason === 'UND_ERR_CONNECT_TIMEOUT') return 'connection timeout';
  if (/ECONNRESET|EPIPE|UND_ERR_SOCKET/.test(reason)) return 'connection reset';
  if (/ENOTFOUND|EAI_AGAIN/.test(reason)) return 'DNS failure';
  if (/TLS|CERT|SSL/.test(reason)) return 'TLS failure';
  if (reason === 'AbortError') return 'cancelled';
  return 'network failure';
}
