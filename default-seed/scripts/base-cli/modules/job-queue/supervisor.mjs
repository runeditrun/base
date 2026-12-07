import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { identity } from './identity.mjs';
import { signalGroup } from './processes.mjs';

const marker = `rer-job-supervisor-${process.argv[2]}`;
process.title = marker;
let stopping = false, started = false, commandEnded = Promise.resolve();
// The command stops what it started before its group is killed: a nested rer
// gives its own process groups their grace and then kills them, and if this
// group were killed first those groups would outlive it. Escalation waits for
// the grace and for the command to exit, and at most commandStopMs.
const commandStopMs = 30000;
function stop() {
  if (stopping) return;
  stopping = true;
  // Remain group leader until escalation: this prevents group-ID reuse while
  // cleanup is in progress and allows the caller to safely finish cancellation.
  signalGroup(process.pid, 'SIGTERM');
  const grace = delay(Math.max(20, Number(process.argv[3])));
  Promise.race([Promise.all([grace, commandEnded]), delay(commandStopMs)]).then(() => signalGroup(process.pid, 'SIGKILL'));
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('disconnect', stop);
const lifetime = await identity({
  socket: process.argv[4],
  onPhase: phase => process.send({ phase })
});
process.send({ ready: { ...lifetime.info, marker, pgid: process.pid } });
process.on('message', async message => {
  if (started || stopping || !message.command) return;
  started = true;
  const relay = message.deployLease ? (await import('../../cli/renewal-relay.mjs')).relayDeployLease : undefined;
  if (stopping) return;
  const child = spawn('/usr/bin/nice', ['-n', String(message.nice), ...message.command],
    { cwd: message.cwd, env: { ...process.env, RER_JOB_MEMBERSHIP: message.membership }, stdio: ['inherit', 'inherit', message.directStderr ? 4 : 'inherit', ...(relay ? ['ipc'] : [])] });
  if (relay) relay(child);
  commandEnded = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  child.once('error', error => process.send?.({ done: { code: 127, error: error.message } }));
  child.once('exit', (code, signal) => {
    if (process.connected) process.send({ done: { code, signal } });
  });
});
