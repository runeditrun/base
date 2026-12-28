import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:os';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { signalGroup, stopGroup } from './processes.mjs';
import { socketPath } from './socket-path.mjs';
import { supervisorStartup } from './startup.mjs';

export function signalExit(signal) { return 128 + (constants.signals[signal] ?? 1); }

// On Darwin the supervisor can kill its group at the same grace deadline
// as the caller. Until Node reaps it, killpg can return EPERM and a sandbox
// can refuse ps. Its exit alone says nothing about surviving descendants.
// After SIGKILL, accept only ESRCH from a probe of the entire group.
async function groupGoneAfterReap(child) {
  if (process.platform !== 'darwin') return false;
  try {
    if (child.exitCode === null && child.signalCode === null)
      await once(child, 'exit', { signal: AbortSignal.timeout(1000) });
    return child.signalCode === 'SIGKILL' && !signalGroup(child.pid, 0);
  } catch (error) {
    if (error.code === 'ABORT_ERR' || error.code === 'EPERM') return false;
    throw error;
  }
}

export async function execute(command, job, config, adopt, signal, onStarted, options = {}) {
  const nonce = randomUUID(), socket = socketPath(`rer-job-supervisor-${nonce}`);
  // The standalone queue keeps the worker's stderr on the caller's descriptor.
  // Only the supervisor's stderr needs a pipe for startup diagnostics.
  const spawnSupervisor = options.spawn ?? spawn;
  const direct = spawnSupervisor === spawn;
  const stdio = ['inherit', 'inherit', 'pipe', 'ipc', ...(direct ? [2] : [])];
  const child = spawnSupervisor(process.execPath, [fileURLToPath(new URL('./supervisor.mjs', import.meta.url)), nonce, String(config.killGraceMs), socket],
    { cwd: job.repository, env: options.env ?? process.env, detached: true, stdio });
  const startup = supervisorStartup(child, socket, job.label, signal, options.onStartup);
  let owner, finish, outcome, readiness, reported = false;
  const done = new Promise(resolve => { finish = resolve; });
  const exited = new Promise(resolve => child.once('close', (code, signame) => {
    finish({ code: code ?? signalExit(signame), signal: signame }); resolve();
  }));
  child.once('error', error => finish({ code: 127, error: error.message }));
  child.on('message', message => {
    if (message.done) { reported = true; finish({ ...message.done,
      code: message.done.code ?? signalExit(message.done.signal) }); }
  });
  // The supervisor is this process's own child, so its exit always arrives. An
  // exit without its done report means the job lost its supervisor; close alone
  // can wait forever, because descendants still hold the inherited output pipes.
  child.once('exit', (code, signame) => {
    if (owner && !reported) finish({ code: code ?? signalExit(signame), signal: signame, supervisorEnded: true,
      error: `${job.label}: the job's supervisor ended before the job finished; what remained of the job was stopped and its slot released.` });
  });
  const ended = () => child.exitCode !== null || child.signalCode !== null;
  const abort = () => finish({ code: signalExit(signal.reason || 'SIGTERM'), signal: signal.reason });
  signal.addEventListener('abort', abort, { once: true });
  try {
    readiness = await startup.ready;
    owner = readiness.owner;
    if (owner) {
      const startupStderr = startup.stopCapture();
      if (direct) {
        if (startupStderr) process.stderr.write(startupStderr);
        child.stderr.pipe(process.stderr, { end: false });
      }
      // Commit the group lease before allowing the supervisor to spawn any work.
      await adopt(owner);
      if (signal.aborted) abort();
      else if (!ended()) {
        await onStarted?.(job);
        if (signal.aborted) abort();
        else if (!ended()) child.send({ command, cwd: job.repository, nice: config.nice, directStderr: direct,
          membership: JSON.stringify({ directory: config.directory, id: job.id, token: job.membership }) });
      }
      outcome = await done;
    }
  } finally {
    signal.removeEventListener('abort', abort);
    try {
      // Stop escaped descendants through custody first, then finish the group
      // this run created even if custody cleanup fails. The ready owner's start
      // time and unique marker protect against a replacement group leader.
      if (!owner) {
        if (!ended()) child.kill('SIGKILL'); // No command has been sent.
        else if (readiness && !readiness.exit) readiness.exit = { code: child.exitCode, signal: child.signalCode };
      }
      try { await options.cleanup?.(child,outcome); }
      finally {
        if (owner && !await stopGroup(owner, config.killGraceMs, () => !ended()) && !await groupGoneAfterReap(child))
          throw Error('Could not confirm custody of the remaining job process group');
      }
      // Its group is stopped; output still arriving on a dead supervisor's pipes
      // comes from escaped descendants, which the caller's cleanup stops.
      if (outcome?.supervisorEnded) { child.stdout?.destroy(); child.stderr?.destroy(); }
      await exited;
      await unlink(socket).catch(error => { if (error.code !== 'ENOENT') throw error; });
    } catch (error) { error.keepLease = true; throw error; }
    finally { startup.stopCapture(); }
  }
  if (outcome) return outcome;
  if (readiness.cancelled) return { code: signalExit(signal.reason || 'SIGTERM'), signal: signal.reason };
  const termination = readiness.exit;
  return { code: termination?.signal ? signalExit(termination.signal) : termination?.code || 1,
    signal: termination?.signal, supervisorEnded: true, error: startup.describe(readiness) };
}
