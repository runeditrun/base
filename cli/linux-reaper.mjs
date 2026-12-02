// A verifier can start its own detached browsers and assert they have been
// collected before it returns. Only an ancestor can adopt and wait for those
// children. Keep that wait outside Node so it cannot steal libuv's exit events.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { fileURLToPath } from 'node:url';

export async function reapDescendants(argv) {
 if (Number(process.env.RER_LINUX_SUBREAPER) === process.ppid || process.send) return;
 const script = fileURLToPath(new URL('./linux-reaper.py', import.meta.url));
 const child = spawn('/usr/bin/python3', ['-IS', script, process.execPath, ...process.execArgv, process.argv[1], ...argv], { stdio: 'inherit' });
 const handlers = new Map(['SIGHUP', 'SIGINT', 'SIGTERM'].map(signal => [signal, () => child.kill(signal)]));
 for (const [signal, handler] of handlers) process.on(signal, handler);
 try {
  return await new Promise((resolve, reject) => {
   // Python is optional for independent checkouts. Rer's own procfs cleanup
   // and direct-child waits work on minimal Node-only hosts as well.
   child.once('error', error => error.code === 'ENOENT' ? resolve(undefined) : reject(error));
   child.once('exit', (code, signal) => resolve({ exitCode: code ?? 128 + constants.signals[signal] }));
  });
 } finally {
  for (const [signal, handler] of handlers) process.off(signal, handler);
 }
}
