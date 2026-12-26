import { refusalView, serverSaid } from './refusal.mjs';

// Bound even a server that keeps issuing fresh cursors. Only a terminal page completes discovery.
const maxPages = 1024;
const lookupFailure = reason => Error(`Tool lookup failed before the tool call. ${reason}`);

/** Every tool the Business MCP lists, across its pages. */
export async function fetchTools(session) {
 const tools = [], seen = new Set();
 let cursor;
 for (let page = 0; page < maxPages; page++) {
  const { result, error } = await session.exchange('tools/list', cursor === undefined ? {} : { cursor });
  if (error) throw lookupFailure(`Business MCP refused tools/list.${serverSaid(refusalView(error).sentence)}`);
  for (const tool of result.tools) tools.push(tool);
  cursor = result.nextCursor;
  if (cursor === undefined) return tools;
  if (typeof cursor !== 'string') throw lookupFailure('Business MCP returned an invalid tools/list cursor.');
  if (seen.has(cursor)) throw lookupFailure('Business MCP repeated a tools/list cursor.');
  seen.add(cursor);
 }
 throw lookupFailure(`Business MCP tools/list exceeded ${maxPages} pages.`);
}

/** A request reply names the agent that wrote it: the one its starter selected for this command (RER_AGENT_KIND, claude
 * or codex), which the owner reads beside the reply. It goes only on request.reply, only to a Business whose request.reply
 * declares agent_kind (an older Business gets the arguments as given), and wins over one given by hand. Without a valid
 * selected kind the arguments go as given. A credential refresh preserves the selected arguments. */
export async function withReplyKind(session, tool, args, env = process.env) {
 const kind = env.RER_AGENT_KIND;
 if (tool !== 'request.reply' || !['claude', 'codex'].includes(kind)) return args;
 const declared = (await fetchTools(session)).find(item => item?.name === tool)?.inputSchema?.properties?.agent_kind;
 if (!declared || Array.isArray(declared.enum) && !declared.enum.includes(kind)) return args;
 return { ...args, agent_kind: kind };
}
