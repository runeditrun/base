import { recordDeployFailure } from './diagnostics.mjs';
import { readinessAPI, readinessWindow } from './readiness-window.mjs';

// A lost write answer often comes with slow reads: each may take 10 s, and they are repeated for 30 s.
const READBACK_MS = 30_000;
const READ_MS = 10_000;
const PAUSE_MS = 2_000;

/** On an ambiguous write, only the provider's current state can confirm it. */
export async function writeWithReadback(api, path, options, { target, read, window }) {
  const clock = window?.clock ?? (() => performance.now());
  const started = performance.now();
  // A write near the outer deadline still needs time to read its result.
  if (window?.active) {
    const remaining = window.remaining();
    const writeMs = Math.max(1,remaining - Math.min(READBACK_MS,remaining / 2));
    options = { ...options, deadlineMs:Math.min(options.deadlineMs ?? Infinity,writeMs) };
  }
  try { return await api.request(path,options); }
  catch (cause) {
    window?.signal?.throwIfAborted();
    if (!uncertain(cause)) throw cause;
    const readback = readinessWindow({totalMs:READBACK_MS,clock,sleep:window?.sleep,signal:window?.signal});
    readback.start();
    const bounded = readinessAPI(api,readback);
    const reader = {...bounded,request:(path,options = {}) => bounded.request(path,{...options,deadlineMs:READ_MS})};
    const remaining = () => Math.min(readback.remaining(),window?.remaining() ?? Infinity);
    let lastError;
    while (remaining() > 0) {
      try {
        const observed = await read(reader);
        if (observed) return observed;
        lastError = undefined;
      } catch (error) {
        window?.signal?.throwIfAborted();
        lastError = error;
        if (!(uncertain(error) || error.status === 404 || error.status === 429 || error.status >= 500)) break;
      }
      const pause = Math.min(PAUSE_MS,remaining());
      if (pause > 0) await readback.sleep(pause);
    }
    const failure = Object.assign(new Error('provider-write-unconfirmed',{cause}), {writeReadback:{
      target, operation:`${options.method} ${path}`, elapsedMs:Math.round(performance.now()-started),
      reason:lastError?.message,
    }});
    throw recordDeployFailure(failure,{step:options.step});
  }
}

function uncertain(error) {
  return error.name === 'TimeoutError' || error.message === 'provider-transport-failed' &&
    (error.providerTransport?.status == null || error.providerTransport.status < 400);
}
