import { createConnection } from 'node:net';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { isAbsolute } from 'node:path';

// The agent side gets only a socket capability. Its environment, files and
// pairing never configure the origin, credentials or executable of the broker.
export async function servePairedApp(args) {
 const path = process.env.RER_APP_BROKER_SOCKET ?? '/run/rer/app-broker.sock';
 if (!isAbsolute(path) || path.includes('\0')) {
  process.stderr.write('RER_APP_BROKER_SOCKET must name an absolute Unix socket path.\n');
  return 1;
 }
 const socket = createConnection({ path, allowHalfOpen: true });
 try {
  await once(socket, 'connect');
  socket.write(JSON.stringify(args) + '\n');
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  process.stdin.pipe(socket);
  for await (const line of lines) {
   const message = JSON.parse(line);
   if (message.closed === true) return 0;
   if (typeof message.diagnostic === 'string') process.stderr.write(message.diagnostic);
   else if (message.jsonrpc === '2.0') process.stdout.write(line + '\n');
   else break;
  }
 } catch { /* Socket and parsing errors have no agent-visible body. */ }
 finally { process.stdin.unpipe(socket); process.stdin.pause(); socket.destroy(); }
 process.stderr.write('The isolated app broker is unavailable. Check the provisioned socket and broker service for this computer.\n');
 return 1;
}
