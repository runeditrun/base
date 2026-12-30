import { pause, combinedSignal } from './cancellation.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assert } from './validation.mjs';

// A single, in-memory deadline travels with this upload. It is deliberately not
// persisted: an old receipt is not evidence of a fresh propagation window.
export function readinessWindow({ totalMs = 90000, clock = () => performance.now(), sleep, signal, timeout = ms => AbortSignal.timeout(ms) } = {}) {
 assert(Number.isFinite(totalMs) && totalMs > 0 && totalMs <= 90000, 'invalid-health-bound');
 let start, held, outside = 0, reads = 0, since;
 const now = () => (reads ? since : clock()) - outside;
 return {
  clock, signal, sleep:ms => pause(ms,signal,sleep), timeout:ms => combinedSignal(signal,timeout(ms)),
  // What the deploy had made ready when the wait began, and /health's last answer: a timeout names what was not.
  conditions: {},
  get active() { return start !== undefined; },
  start() { start ??= now(); },
  // The time `read` takes does not count: how fast Cloudflare's API answers says nothing about the Worker.
  async excluding(read) {
   if (!reads++) since = clock();
   try { return await read(); } finally { if (!--reads) outside += clock() - since; }
  },
  // A separate bound on the same clock, started now: the uploaded version's readback, which comes before activation.
  begin(limitMs = totalMs) { const next = readinessWindow({totalMs:Math.min(limitMs,totalMs),clock,sleep,signal,timeout}); next.start(); return next; },
  // A new public name is not the application: until it answers, its own bound applies. The first answer starts the window anew.
  hold(limitMs) { held = {since:now(), limitMs}; },
  release() { if (held) { held = undefined; start = now(); } },
  remaining() {
   if (held) return Math.max(0, held.limitMs - (now() - held.since));
   return start === undefined ? totalMs : Math.max(0, totalMs - (now() - start));
  },
  async pause() { const left = this.remaining(); if (left > 0) await this.sleep(Math.min(2000, left)); },
 };
}

// Custom deploy hooks can claim before returning their result. Keep the proof
// inside their current observation scope, never in a process-global cache.
const observations = new AsyncLocalStorage();
export const observeReadiness = run => observations.getStore() ? run() : observations.run(new Map(), run);
export const rememberReadiness = deployed => observations.getStore()?.set(deployed.origin, deployed);
export const observedReadiness = origin => observations.getStore()?.get(origin);

export function readinessAPI(api, window, failure = 'deployment-readiness-timeout') {
 return {...api, request(path, options = {}) {
  window.signal?.throwIfAborted();
  const remaining = Math.min(window.remaining(),options.deadlineMs ?? Infinity);
  if (!(remaining > 0)) throw readinessTimeout(window, failure);
  const deadline = window.timeout(Math.max(1, Math.ceil(remaining)));
  return api.request(path, {...options, deadlineMs:remaining, signal:options.signal ? AbortSignal.any([options.signal,deadline]) : deadline});
 }};
}

/** For the checks after activation: a provider read keeps its own time limit, however little of the window is left, and
 * takes nothing from it. What can change something stays inside the window. */
export function checkingAPI(api, window) {
 const bounded = readinessAPI(api, window);
 return {...api, list:(...args) => window.excluding(() => api.list(...args)),
  request:(path, options = {}) => options.readOnly || (options.method ?? 'GET') === 'GET' ? window.excluding(() => api.request(path, options)) : bounded.request(path, options)};
}

export function readinessTimeout(window, failure = 'deployment-readiness-timeout') {
 return Object.assign(new Error(failure), {readiness:{...window?.conditions}});
}
