import { performance } from 'node:perf_hooks';
import { probeIdentity } from './identity.mjs';

const PHASE_TIMEOUT_MS = 10_000;
const STARTUP_LIMIT_MS = 60_000;
const STDERR_LIMIT = 4096;

export function supervisorStartup(child, socket, label, signal, report) {
  const start = performance.now(), limit = start + STARTUP_LIMIT_MS;
  const elapsed = () => `${((performance.now() - start) / 1000).toFixed(1)} s`;
  const probe = new AbortController();
  const seen = new Set();
  let phase = 'launching the supervisor', slow = false, checking = false;
  let timer, notice, stderr = '';
  const capture = chunk => { stderr = (stderr + chunk).slice(-STDERR_LIMIT); };
  child.stderr?.on('data', capture);

  const ready = new Promise(resolve => {
    const finish = result => {
      const detail = { phase, elapsed: elapsed(), ...result };
      clearTimeout(timer);
      clearTimeout(notice);
      child.off('message', message);
      child.off('exit', exited);
      child.off('error', failed);
      signal.removeEventListener('abort', cancelled);
      probe.abort();
      resolve(detail);
    };
    const timedOut = () => finish({ reason: performance.now() >= limit ? 'startup deadline exceeded' : 'startup stopped making progress' });
    const arm = () => {
      clearTimeout(timer);
      // Before Node enters the child it cannot announce a phase. Give exec and
      // module loading the remaining startup budget, while still reporting a
      // slow launch. Once the child speaks, each identity step must progress.
      const remaining = Math.max(1, Math.ceil(limit - performance.now()));
      timer = setTimeout(timedOut, seen.size ? Math.min(PHASE_TIMEOUT_MS, remaining) : remaining);
    };
    const advance = next => {
      seen.add(next);
      phase = next;
      arm();
      if (slow) report?.(`${label}: job supervisor is ${phase} after ${elapsed()}.`);
    };
    const verify = async owner => {
      advance('checking the identity socket');
      try {
        if (!await probeIdentity(owner, probe.signal)) throw Error('Socket answered with a different identity');
      } catch (error) {
        if (!probe.signal.aborted) finish({ reason: 'identity socket check failed', socketError: error.message });
        return;
      }
      if (probe.signal.aborted) return;
      if (performance.now() >= limit) return timedOut();
      if (slow) report?.(`${label}: job supervisor ready after ${elapsed()}.`);
      finish({ owner });
    };
    const message = value => {
      if (performance.now() >= limit) return timedOut();
      if (checking) return;
      if (typeof value?.phase === 'string' && !seen.has(value.phase)) advance(value.phase);
      if (!value?.ready) return;
      if (value.ready.pid !== child.pid || value.ready.socket !== socket || !value.ready.start || !value.ready.token)
        return finish({ reason: 'invalid supervisor identity' });
      checking = true;
      void verify(value.ready);
    };
    const exited = (code, signal) => finish({ reason: 'supervisor exited before readiness', exit: { code, signal } });
    const failed = error => finish({ reason: 'could not start the supervisor', spawnError: error.message });
    const cancelled = () => finish({ cancelled: true });
    child.on('message', message);
    child.once('exit', exited);
    child.once('error', failed);
    signal.addEventListener('abort', cancelled, { once: true });
    notice = setTimeout(() => {
      slow = true;
      report?.(`${label}: still starting the job supervisor after ${elapsed()} (phase: ${phase}).`);
    }, PHASE_TIMEOUT_MS);
    arm();
    if (signal.aborted) cancelled();
  });

  return {
    ready,
    stopCapture() { child.stderr?.off('data', capture); return stderr; },
    describe({ reason, phase, elapsed, exit, socketError, spawnError }) {
      const termination = exit ? (exit.signal ? `; signal ${exit.signal}` : `; exit code ${exit.code}`) : '';
      return `${label}: job supervisor failed after ${elapsed} in phase "${phase}": ${reason}${termination}.` +
        (socketError ? `\nSocket error: ${socketError}` : '') +
        (spawnError ? `\nSpawn error: ${spawnError}` : '') +
        `\nSupervisor stderr tail:\n${stderr.trim() || '(no output)'}`;
    }
  };
}
