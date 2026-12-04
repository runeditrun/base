import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

export function openAppBridge(t, { app, entry, args, cwd, clientEnv, clean }) {
 const child = spawn(process.execPath, [entry, 'business', 'app', 'mcp', '--app', app, ...args],
  { cwd, env: clientEnv, stdio: 'pipe', signal: AbortSignal.timeout(25_000) });
 const closed = once(child, 'close');
 const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
 let stderr = '';
 child.stderr.on('data', chunk => { stderr += chunk; });
 t.after(() => { if (child.exitCode === null) child.kill(); });
 let id = 0;
 return {
  async rpc(method, params = {}) {
   child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
   const { value } = await lines.next();
   assert.ok(value, 'expected one MCP reply on stdout');
   assert.ok(clean(value), 'no broker proof, device, issuer body or app bearer on stdout');
   const response = JSON.parse(value);
   assert.equal(response.id, id);
   return response;
  },
  async close() {
   child.stdin.end();
   assert.deepEqual(await closed, [0, null]);
   assert.ok((await lines.next()).done, 'stdout ends after the final reply');
   assert.ok(clean(JSON.stringify([child.spawnargs, clientEnv])), 'CLI argv and environment omit private exchange data');
   assert.ok(clean(stderr), 'stderr omits private exchange data');
   return stderr;
  },
 };
}

export async function installationDiagnosticChecks(business, start, seed, installation) {
 const row = { id: installation, business_id: 'biz_1', settings_json: '{}' };
 const status = (fields, result = {}) => ({ result: { structuredContent: { installation: { ...row, ...fields } }, ...result } });
 const detail = `private fixture detail ${business.credential}`;
 const pairedSettings = JSON.stringify({ business: { target: seed } });
 const cases = [
  ['unpaired', status({})],
  ['RPC refusal', { error: { code: -32000, message: detail } }],
  ['tool refusal', status({ settings_json: pairedSettings }, { isError: true, content: [{ type: 'text', text: detail }] })],
  ['HTTP refusal', { httpError: { status: 403, body: { error: detail } } }],
  ['other Business', status({ business_id: 'biz_2', settings_json: pairedSettings })],
  ['other installation', status({ id: 'other-installation', settings_json: pairedSettings })],
 ];
 for (const [scenario, reply] of cases) {
  const requests = [];
  business.setMcpHandler(({ params }) => { requests.push(params); return reply; });
  const bridge = start(installation);
  const rpc = await bridge.rpc('initialize');
  const stderr = await bridge.close();
  const output = JSON.stringify(rpc) + stderr;
  assert.ok(!output.includes('private fixture detail') && !output.includes(business.credential), scenario);
  assert.equal(rpc.error.code, -32000, scenario);
  assert.equal(stderr, rpc.error.message + '\n', scenario);
  if (scenario === 'unpaired') {
   assert.match(stderr, /seed_token_unavailable/);
   assert.match(stderr, /call installations\.list.*installation_id.*app ID.*call app\.pair.*deploy.*trust configuration.*call app\.verify_owner/i);
   assert.ok(stderr.includes(installation));
  } else {
   assert.match(stderr, /installation\.status.*check.*access/i, scenario);
   assert.doesNotMatch(stderr, /seed_token_unavailable|app\.pair/, scenario);
  }
  assert.deepEqual(requests, [{ name: 'installation.status', arguments: { installation_id: installation } }], scenario);
 }
}
