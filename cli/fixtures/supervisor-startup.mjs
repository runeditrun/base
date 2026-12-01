import { basename } from 'node:path';
import fs from 'node:fs/promises';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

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
  const createServer = net.createServer;
  net.createServer = (...args) => {
   const server = createServer(...args);
   const listen = server.listen;
   server.listen = (...options) => {
    void delay(6_000).then(() => listen.apply(server, options));
    return server;
   };
   return server;
  };
 }
 syncBuiltinESMExports();
}
