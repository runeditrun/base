// Per-connection worker, started only by the separate broker supervisor. fd 3
// is private configuration. stdin/stdout carry the accepted Unix socket.
import { closeSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Api, originUrl } from './api.mjs';
import { appMcpOptions } from './app-access.mjs';
import { appGrants } from './app-grants.mjs';
import { appMcpClient } from './app-mcp.mjs';
import { bridge } from './mcp-bridge.mjs';
import { mcpClient } from './questions.mjs';
import { redact } from './errors.mjs';

function configuration() {
 let config;
 try { config = JSON.parse(readFileSync(3, 'utf8')); } finally { closeSync(3); }
 const { origin, businessId, deviceCredential, brokerSecret } = config;
 if (typeof origin !== 'string' || origin !== originUrl(origin)
  || typeof businessId !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(businessId)
  || typeof deviceCredential !== 'string' || !/^bz_device_[A-Za-z0-9_-]+$/.test(deviceCredential)
  || typeof brokerSecret !== 'string' || !/^[a-f0-9]{64}$/.test(brokerSecret)) throw Error();
 return { origin, businessId, deviceCredential, brokerSecret };
}

async function serve() {
 const state = configuration();
 const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();
 const first = await lines.next();
 const options = !first.done && first.value.length <= 8192 && appMcpOptions(JSON.parse(first.value));
 if (!options) throw Error();
 const api = new Api(state.origin, state.deviceCredential);
 async function issue(request) {
  let response;
  try {
   response = await fetch(state.origin + '/api/business/executors/app-token', {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + state.deviceCredential, 'X-RER-App-Broker': state.brokerSecret },
    body: JSON.stringify(request),
   });
   if (response.status === 201) return await response.json();
   await response.body?.cancel();
  } catch { throw Error('The isolated app broker could not complete the private exchange.'); }
  throw Error(`Business refused the private app exchange (HTTP ${response.status}). Check broker provisioning and the owner’s current app consent.`);
 }
 const grants = appGrants(options, issue, [state.deviceCredential, state.brokerSecret]);
 const connect = async () => {
  const business = await mcpClient(api, state, { appBridge: true });
  return appMcpClient(business, state, grants);
 };
 await bridge({ app: true, connect, lines, safe: text => redact(grants.mask(text)),
  errors: { write: diagnostic => process.stdout.write(JSON.stringify({ diagnostic }) + '\n') } });
 process.stdout.write('{"closed":true}\n');
}

try { await serve(); }
catch {
 // Configuration and input parsing exceptions may quote the offending bytes.
 process.stderr.write('The isolated app broker could not start or complete the session. Check its private configuration and socket.\n');
 process.exitCode = 1;
}
