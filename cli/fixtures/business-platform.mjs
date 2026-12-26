import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const rer = fileURLToPath(new URL('../../global/rer.mjs', import.meta.url));

export function rerBusiness(args, { cwd, env, input, entry = rer }) {
 return new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['--', entry, 'business', ...args], {
   cwd, env, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], timeout: Array.isArray(input) ? 30_000 : 0,
  });
  if (Array.isArray(input)) {
   // Send the next MCP request only after receiving the previous reply.
   const frames = input.values();
   const next = () => {
    const frame = frames.next();
    if (frame.done) child.stdin.end();
    else child.stdin.write(JSON.stringify(frame.value) + '\n');
   };
   createInterface({ input: child.stdout }).on('line', next);
   next();
  } else if (input !== undefined) child.stdin.end(input);
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('error', reject);
  child.on('close', code => resolve({ code, stdout, stderr }));
 });
}

// The platform is the network edge: pairing, the device's own routes and the MCP door, as app.runeditrun.com answers them.
// holdMs holds each poll's answer, as the owner's Approve landing mid-poll does; approve: false answers every poll
// authorization_pending. Once a poll answers with the credential the pairing is consumed, whether or not anyone read
// the answer, and every later poll is refused with pairing_used.
// cloudflare answers POST /executors/cloudflare-token as the Business would: ({ headers, body }) => { status?, body }.
// tokenSeconds is the lifetime the Business gives a scoped tool bearer.
export async function platform(t, { holdMs = 0, approve = true, sender, cloudflare, tokenSeconds = 300, responses = new Map() } = {}) {
 const credential = 'bz_device_' + 'd'.repeat(43), seen = [], tasks = [], tools = [], replies = [];
 let consumed = false, answered, expireNextReply = false;
 const approved = new Promise(resolve => { answered = resolve; });
 const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const json = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
  const { url, method } = request, origin = `http://127.0.0.1:${server.address().port}`, bearer = request.headers.authorization;
  seen.push({ method, url, bearer, body, headers: request.headers });
  if (method === 'POST' && url === '/api/business/executors/device-pairings') return json(201, { device_code: 'bz_pairing_' + 'p'.repeat(43), user_code: 'WDJB-MJHT', verification_uri: `${origin}/business/biz_1/pair`, business_id: 'biz_1', interval: 1, expires_in: 600, expires_at: new Date(Date.now() + 600_000).toISOString() });
  if (method === 'POST' && url === '/api/business/executors/device-pairings/poll') {
   if (consumed) return json(410, { error: 'pairing already used', code: 'pairing_used' });
   await new Promise(resolve => setTimeout(resolve, holdMs));
   if (!approve) return json(202, { status: 'authorization_pending', interval: 1, expires_at: new Date(Date.now() + 600_000).toISOString() });
   consumed = true; answered();
   return json(200, { status: 'paired', device_credential: credential, business_id: 'biz_1', executor_id: 'exe_1', idle_expires_at: new Date(Date.now() + 86_400_000).toISOString() });
  }
  if (bearer !== `Bearer ${credential}` && !bearer?.startsWith('Bearer bz_task_')) return json(401, { error: 'unknown credential' });
  if (url === '/api/business/executors/token' && responses.has('mint')) return json(responses.get('mint'), {});
  if (method === 'POST' && url === '/api/business/executors/self/connect' && bearer === `Bearer ${credential}`) return json(200, { status: 'connected' });
  if (method === 'GET' && url === '/api/business/executors/self') return json(200, {
   business: { id: 'biz_1', name: 'Riverside Accounting', legal_name: null }, local_scan: { state: 'done' },
  });
  if (method === 'DELETE' && url === '/api/business/executors/self') return json(200, { revoked: true });
  if (url === '/api/business/executors/token') return json(200, { access_token: 'bz_task_' + 't'.repeat(43), token_type: 'Bearer', audience: `${origin}/api/business/mcp`, task_id: null, expires_in: tokenSeconds, expires_at: new Date(Date.now() + tokenSeconds * 1000).toISOString() });
  if (cloudflare && method === 'POST' && url === '/api/business/executors/cloudflare-token') {
   const answer = cloudflare({ headers: request.headers, body: JSON.parse(body) });
   return json(answer.status ?? 200, answer.body);
  }
  const revoked = /^\/api\/business\/executors\/cloudflare-token\/([a-f0-9-]{36})\/revoke$/.exec(url);
  if (cloudflare && method === 'POST' && revoked) return json(200, { lease_id: revoked[1], cleanup_status: 'revoked', provider_credential_revoked: true });
  if (url === '/api/business/mcp') {
   const rpc = JSON.parse(body);
   if (responses.has(rpc.method)) {
    const reply = responses.get(rpc.method);
    if (typeof reply === 'function') return reply(response, rpc);
    return typeof reply === 'number' ? json(reply, {}) : json(200, { jsonrpc: '2.0', id: rpc.id, result: reply });
   }
   // Every request.reply sent, and a task bearer that expires once in flight: rer mints another and sends the same body.
   if (rpc.params?.name === 'request.reply') replies.push(rpc.params.arguments);
   if (rpc.params?.name === 'request.reply' && expireNextReply) { expireNextReply = false; return json(401, { error: 'token expired' }); }
   if (rpc.method === 'tools/list') return json(200, { jsonrpc: '2.0', id: rpc.id, result: { tools } });
   if (rpc.method === 'notifications/initialized') { response.writeHead(202, { 'content-length': '0' }); return response.end(); }
   if (rpc.method === 'initialize') return json(200, { jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'business' } } });
   if (rpc.params?.name === 'mail.sender' && sender) {
    const answer = await sender(rpc.params.arguments);
    if (answer.http) return json(answer.http, answer.body);
    return json(200, { jsonrpc: '2.0', id: rpc.id, ...answer });
   }
   const structuredContent = rpc.params.name === 'next_question' ? { tasks } : { hand_off: 'connect Cloudflare next', ...(rpc.method === 'tools/call' ? { got: rpc.params?.arguments } : {}) };
   return json(200, { jsonrpc: '2.0', id: rpc.id, result: { isError: false, structuredContent } });
  }
  json(404, { error: 'not here' });
 });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
 const polls = () => seen.filter(request => request.url.endsWith('/poll')).length;
 return { origin: `http://127.0.0.1:${server.address().port}`, credential, seen, polls, approved, tasks, tools, replies, expireReply: () => { expireNextReply = true; } };
}
