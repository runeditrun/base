import { createInterface } from 'node:readline';
import { mcpClient } from './questions.mjs';
import { paired } from './local-commands.mjs';
import { describe, redact } from './errors.mjs';
import { refusalView, toolRefusal, serverSaid } from './refusal.mjs';
import { senderCommand } from './mail-sender-call.mjs';
import { withReplyKind } from './tool-list.mjs';
import { callProblem } from './call-input.mjs';

const protocolVersion = '2025-11-25';
const forwarded = /^(tools|resources|prompts|completion|logging)\//;

// A Number can collapse distinct request IDs. Keep the original numeric token
// by its containing object, so only the envelope ID changes representation.
// Nested IDs in tool arguments still go through the normal precision checks.
function parseRequest(line) {
 const ids = new WeakMap();
 const message = JSON.parse(line, function (key, value, context) {
  if (key === 'id' && typeof value === 'number') ids.set(this, context.source);
  return value;
 });
 if (ids.has(message)) message.id = JSON.rawJSON(ids.get(message));
 return message;
}

/** A local stdio MCP server for an agent (Claude Code, Codex): newline-delimited JSON-RPC in, the same out. Calls go to the
 * Business MCP with a bearer minted from this computer's pairing and minted again when it nears expiry or is refused, so the
 * agent never holds a token. Only protocol messages are written to stdout; everything else goes to stderr. */
export async function bridge({ input = process.stdin, output = process.stdout, errors = process.stderr } = {}) {
 let session;
 const connection = () => session ??= (async () => {
  const { state, api } = await paired();
  return mcpClient(api, state);
 })().catch(error => { session = undefined; throw error; });
 const send = message => output.write(redact(JSON.stringify({ jsonrpc: '2.0', ...message })) + '\n');
 const fail = (id, code, text) => send({ id, error: { code, message: text } });
 const invalidId = () => fail(null, -32600, 'Use a number or a non-sensitive string for the request ID.');

 async function handle(message, source) {
  const { id, method, params } = message;
  if (typeof method !== 'string') return;
  if (id === undefined || id === null) return; // A notification needs no answer.
  if (!JSON.isRawJSON(id) && typeof id !== 'string') return invalidId();
  const wireId = JSON.stringify(id);
  if (redact(wireId) !== wireId) return invalidId();
  try {
   if (method === 'ping') return send({ id, result: {} });
   if (method === 'tools/call') {
    const args = params?.arguments ?? null;
    const problem = callProblem(source, message, { tool: params?.name, need: args?.need, args });
    if (problem) return fail(id, -32602, problem);
    if (params?.name === 'mail.sender') return fail(id, -32602, `This sender requires a private destination. Run ${senderCommand()}.`);
   }
   const upstream = await connection();
   // Pairing can add device credentials to the redactor. Never send a tool
   // request if the caller would receive a different ID in its reply.
   if (redact(wireId) !== wireId) return invalidId();
   if (method === 'initialize') {
    const { capabilities, instructions } = upstream.initialized;
    return send({ id, result: { protocolVersion, capabilities: capabilities ?? {}, serverInfo: { name: 'rer-business', version: '1.0.0' }, ...(typeof instructions === 'string' ? { instructions } : {}) } });
   }
   if (!forwarded.test(method)) return fail(id, -32601, `Method not found: ${method.slice(0, 80)}`);
   const forward = method === 'tools/call' && params?.name === 'request.reply'
    ? { ...params, arguments: await withReplyKind(upstream, params.name, params.arguments ?? {}) } : params ?? {};
   const response = await upstream.exchange(method, forward);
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
   errors.write(describe(error) + '\n');
   if (redact(wireId) !== wireId) return invalidId();
   fail(id, -32000, describe(error));
  }
 }

 const pending = new Set();
 const lines = createInterface({ input, crlfDelay: Infinity });
 for await (const line of lines) {
  if (!line.trim()) continue;
  let message;
  try { message = parseRequest(line); } catch { fail(null, -32700, 'Parse error'); continue; }
  if (message === null || typeof message !== 'object' || Array.isArray(message)) { fail(null, -32600, 'Invalid request'); continue; }
  const work = handle(message, line).finally(() => pending.delete(work));
  pending.add(work);
 }
 await Promise.all(pending);
 return 0;
}
