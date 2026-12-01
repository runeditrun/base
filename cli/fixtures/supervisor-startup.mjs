import { basename } from 'node:path';
import fs from 'node:fs/promises';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

if (basename(process.argv[1] ?? '') === 'supervisor.mjs') {
 const mode = process.env.RER_TEST_SUPERVISOR;
 const chmod = fs.chmod;
 fs.chmod = async (...args) => {
  if (mode === 'killed') {
   await new Promise(resolve => process.stderr.write('Supervisor interrupted during startup.\n', resolve));
   process.kill(process.pid, 'SIGKILL');
  }
  if (mode === 'slow') await delay(6_000);
  return chmod(...args);
 };
 if (mode === 'slow') {
  const readFile = fs.readFile;
  fs.readFile = async (path, ...args) => {
   if (path === `/proc/${process.pid}/stat`) await delay(6_000);
   return readFile(path, ...args);
  };
  const execFile = childProcess.execFile;
  const delayedExecFile = (...args) => execFile(...args);
  delayedExecFile[promisify.custom] = async (...args) => {
   const result = await execFile[promisify.custom](...args);
   if (args[0] === '/bin/ps') await delay(6_000);
   return result;
  };
  childProcess.execFile = delayedExecFile;
 }
 syncBuiltinESMExports();
}
