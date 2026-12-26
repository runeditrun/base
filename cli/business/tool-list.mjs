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

export async function toolProperties(session, name) {
 const tools = await fetchTools(session);
 return tools.filter(tool => tool.name === name).map(tool => tool.inputSchema?.properties ?? {});
}

// Overlapping pages need only agree on the decision this invocation uses. An unlisted tool gets no rewrites.
export function agreed(declarations, decide) {
 const decisions = new Set(declarations.map(decide));
 if (decisions.size > 1) throw lookupFailure('Business MCP returned conflicting declarations for the requested tool.');
 return decisions.has(true);
}

/** A request reply names the agent that wrote it: the one its starter selected for this command (RER_AGENT_KIND, claude
 * or codex), which the owner reads beside the reply. It goes only on request.reply, only to a Business whose request.reply
 * declares agent_kind (an older Business gets the arguments as given), and wins over one given by hand. Without a valid
 * selected kind the arguments go as given. A credential refresh preserves the selected arguments. */
export async function withReplyKind(session, tool, args, env = process.env, properties) {
 const kind = env.RER_AGENT_KIND;
 if (tool !== 'request.reply' || !['claude', 'codex'].includes(kind)) return args;
 const supported = agreed(properties ?? await toolProperties(session, tool), ({ agent_kind }) =>
  Boolean(agent_kind) && (!Array.isArray(agent_kind.enum) || agent_kind.enum.includes(kind)));
 return supported ? { ...args, agent_kind: kind } : args;
}
