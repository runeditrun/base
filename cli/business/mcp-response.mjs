import { unconfirmed } from './errors.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// A matching envelope can carry either a protocol error or a tool refusal.
// The stdio bridge can also pass through unstructured MCP content.
export function checkedResponse(reply, id, method) {
 if (!object(reply) || reply.jsonrpc !== '2.0' || reply.id !== id
  || Object.hasOwn(reply, 'result') === Object.hasOwn(reply, 'error'))
  throw unconfirmed('Business returned an invalid or mismatched MCP reply.');
 if (Object.hasOwn(reply, 'error')) {
  if (!Number.isInteger(reply.error?.code) || typeof reply.error.message !== 'string')
   throw unconfirmed('Business returned an invalid MCP error.');
  return reply;
 }
 const result = reply.result;
 if (!object(result)) throw unconfirmed('Business returned an invalid MCP result.');
 if (method === 'tools/list' && (!Array.isArray(result.tools) || result.tools.some(tool => typeof tool?.name !== 'string')))
  throw unconfirmed('Business returned an invalid tool list.');
 if (method === 'tools/call') {
  const { content, structuredContent, isError } = result;
  if (isError !== undefined && typeof isError !== 'boolean'
   || structuredContent !== undefined && !object(structuredContent)
   || content !== undefined && (!Array.isArray(content) || content.some(part =>
    typeof part?.type !== 'string' || part.type === 'text' && typeof part.text !== 'string'))
   || !isError && !structuredContent && !content?.length)
   throw unconfirmed('Business returned an unusable tool result.');
 }
 return reply;
}

// A failed prerequisite cannot tell us anything about an earlier invocation.
// Preserve its own status, device handling and exit without attributing it to a tool.
export function beforeTool(error, stage) {
 if (error instanceof Error && !error.beforeTool) {
  error.beforeTool = true;
  if (error.diagnostic || error.definiteRefusal) error.message = `${stage} ${error.diagnostic ?? error.message}`;
  error.outcomeUnknown = false;
 }
 return error;
}
