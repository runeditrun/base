import { createInterface } from 'node:readline';
import { Api } from './api.mjs';
import { mcpClient, mcpProtocolVersion } from './questions.mjs';
import { paired } from './local-commands.mjs';
import { describe, redact } from './errors.mjs';
import { refusalView, toolRefusal, serverSaid } from './refusal.mjs';

const forwarded = /^(tools|resources|prompts|completion|logging)\//;

/** A local stdio MCP server for an agent (Claude Code, Codex): newline-delimited JSON-RPC in, the same out. Calls go to the
 * Business or a paired app. Only protocol messages are written to stdout; diagnostics go to stderr. */
export async function bridge({ app, input = process.stdin, output = process.stdout, errors = process.stderr } = {}) {
 const grants = app && (await import('./app-grants.mjs')).appGrants(app);
 let session;
 const connection = () => session ??= (async () => {
  const { state, credential } = await paired();
  const business = await mcpClient(new Api(state.origin, credential), state, { appBridge: Boolean(app) });
  return app ? (await import('./app-mcp.mjs')).appMcpClient(business, state, grants) : business;
 })().catch(error => { session = undefined; throw error; });
 const safe = text => redact(grants ? grants.mask(text) : text);
 const send = message => output.write(safe(JSON.stringify({ jsonrpc: '2.0', ...message })) + '\n');
 const fail = (id, code, text) => send({ id, error: { code, message: text } });

 async function handle(message) {
  const { id, method, params } = message;
  if (typeof method !== 'string') return;
  if (id === undefined || id === null) return; // A notification needs no answer.
  try {
   if (method === 'ping') return send({ id, result: {} });
   if (app && !['initialize', 'tools/list', 'tools/call'].includes(method)) return fail(id, -32601, 'Method not found on the paired app bridge.');
   const upstream = await connection();
   if (method === 'initialize') {
    const { capabilities, instructions, serverInfo } = upstream.initialized;
    return send({ id, result: { protocolVersion: mcpProtocolVersion, capabilities: capabilities ?? {}, serverInfo: app ? serverInfo : { name: 'rer-business', version: '1.0.0' }, ...(typeof instructions === 'string' ? { instructions } : {}) } });
   }
   if (!app && !forwarded.test(method)) return fail(id, -32601, `Method not found: ${method.slice(0, 80)}`);
   const response = await upstream.exchange(method, params ?? {});
   if (app) return send(response.error ? { id, error: response.error } : { id, result: response.result });
   if (response.error) {
    const { code } = response.error;
    return send({ id, error: { code: Number.isInteger(code) ? code : -32000, message: `Business MCP refused ${method}.${serverSaid(refusalView(response.error).sentence)}` } });
   }
   if (response.result?.isError) {
    const data = toolRefusal(response.result);
    return send({ id, result: { isError: true, content: [{ type: 'text', text: `Business refused.${serverSaid(data.message)}` }], structuredContent: data } });
   }
   send({ id, result: response.result });
  } catch (error) {
   const reason = safe(describe(error));
   errors.write(reason + '\n');
   fail(id, -32000, reason);
  }
 }

 const pending = new Set();
 const lines = createInterface({ input, crlfDelay: Infinity });
 for await (const line of lines) {
  if (!line.trim()) continue;
  let message;
  try { message = JSON.parse(line); } catch { fail(null, -32700, 'Parse error'); continue; }
  if (message === null || typeof message !== 'object' || Array.isArray(message)) { fail(null, -32600, 'Invalid request'); continue; }
  const work = handle(message).finally(() => pending.delete(work));
  pending.add(work);
 }
 await Promise.all(pending);
 return 0;
}
