import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The test supervisor passes a private descriptor to a fresh broker for each
// accepted socket. No pairing state or agent-selected environment is inherited.
export async function brokerFixture(t, cwd, business, brokerSecret, exported) {
 const path = join(cwd, exported ? 'exported.sock' : 'source.sock');
 const source = exported ? '../../default-seed/scripts/base-cli/cli/business/' : '../business/';
 const entry = fileURLToPath(new URL(source + 'app-broker.mjs', import.meta.url));
 const exits = [];
 const diagnostics = [];
 let proof = brokerSecret;
 const server = createServer({ allowHalfOpen: true }, socket => {
  const child = spawn(process.execPath, [entry], { cwd, env: {}, stdio: [socket, socket, 'pipe', 'pipe'] });
  child.stderr.on('data', data => diagnostics.push(data.toString()));
  child.stdio[3].end(JSON.stringify({ origin: business.origin, businessId: 'biz_1', deviceCredential: business.credential, brokerSecret: proof }));
  socket.destroy();
  exits.push(once(child, 'close'));
 });
 server.listen(path);
 await once(server, 'listening');
 t.after(async () => {
  await new Promise(resolve => server.close(resolve));
  for (const exit of await Promise.all(exits)) assert.deepEqual(exit, [0, null]);
  assert.ok(diagnostics.length === 0, 'broker logs stayed empty');
 });
 return { path, useProof(value) { proof = value; } };
}
