import { refusalView, serverSaid } from './refusal.mjs';

/** Every tool the Business MCP lists, across its pages. */
export async function fetchTools(session) {
 const tools = [];
 let cursor;
 for (let page = 0; page < 20; page++) {
  const response = await session.exchange('tools/list', cursor ? { cursor } : {});
  if (response.error) throw Error(`Business MCP refused tools/list.${serverSaid(refusalView(response.error).sentence)}`);
  tools.push(...(Array.isArray(response.result?.tools) ? response.result.tools : []));
  cursor = response.result?.nextCursor;
  if (!cursor) break;
 }
 return tools;
}

/** A request reply names the agent that wrote it: the one its starter selected for this command (RER_AGENT_KIND, claude
 * or codex), which the owner reads beside the reply. It goes only on request.reply, only to a Business whose request.reply
 * declares agent_kind (an older Business gets the arguments as given), and wins over one given by hand. Without a valid
 * selected kind the arguments go as given. Worked out once per call, so a transport retry resends the same arguments. */
export async function withReplyKind(session, tool, args, env = process.env) {
 const kind = env.RER_AGENT_KIND;
 if (tool !== 'request.reply' || !['claude', 'codex'].includes(kind)) return args;
 const declared = (await fetchTools(session)).find(item => item?.name === tool)?.inputSchema?.properties?.agent_kind;
 if (!declared || Array.isArray(declared.enum) && !declared.enum.includes(kind)) return args;
 return { ...args, agent_kind: kind };
}
