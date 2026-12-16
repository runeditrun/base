import { rerInvocation } from '../shared.mjs';
import { mcpClient, ownerLink } from './questions.mjs';
import { ApiError } from './api.mjs';
import { paired } from './local-commands.mjs';
import { describe, redact } from './errors.mjs';
import { rows, aliases } from './agent-table.mjs';
import { parseArguments, place, alias, missing, Usage } from './agent-args.mjs';
import { plain, refusalText, clean } from './agent-output.mjs';
import { agentUsage } from './agent-help.mjs';
import { toolRefusal } from './refusal.mjs';
import { issueSender, senderCommand, SenderCallError } from './mail-sender-call.mjs';
import { fetchTools, withReplyKind } from './tool-list.mjs';

class Refused extends Error {
 constructor(data) { super(data?.message ?? 'Business refused the action.'); this.data = data; }
}

// A tool's structuredContent, or the refusal it came back with.
async function invoke(session, tool, args) {
 const result = await session.call(tool, args);
 if (result?.isError) throw new Refused(toolRefusal(result));
 if (!result?.structuredContent || typeof result.structuredContent !== 'object') throw Error(`Business returned no result for ${tool}.`);
 return result.structuredContent;
}

// The argument names a row sends, or the ones a called tool's input schema declares (none if the tool is not listed).
async function declaredBy(row, args, session) {
 if (!Object.keys(aliases).some(short => Object.hasOwn(args, short))) return new Set();
 if (!row.name.startsWith('call ')) return new Set([...(row.required ?? []), row.positional].filter(Boolean));
 const tool = (await fetchTools(session)).find(item => item.name === row.tool);
 return new Set(Object.keys(tool?.inputSchema?.properties ?? {}));
}

async function work(row, parsed, session, out) {
 const placed = place(row, parsed), args = await withReplyKind(session, row.tool, alias(placed, await declaredBy(row, placed, session))), absent = missing(row, args), { control } = parsed;
 if (absent.length) throw new Usage(`${row.tool} needs ${absent.map(name => `--${name.replaceAll('_', '-')}`).join(', ')}. Run ${rerInvocation()} business ${row.name.split(' ')[0]} --help.`);
 if (row.tool === 'mail.sender') {
  out.result(row.tool, await issueSender(session, args, control.envFile));
  return;
 }
 out.result(row.tool, await invoke(session, row.tool, args));
}

// Lines for a person, or with --json only the tool's structuredContent.
function output(json) {
 return {
  result: (tool, data) => { if (json) process.stdout.write(redact(JSON.stringify(data)) + '\n'); else for (const line of plain(tool, data)) process.stdout.write(redact(line) + '\n'); },
 };
}

async function listTools(session, json) {
 const tools = await fetchTools(session);
 if (json) process.stdout.write(redact(JSON.stringify({ tools })) + '\n');
 else for (const tool of tools) process.stdout.write(`${clean(tool.name, 80)}  ${clean(String(tool.description ?? '').split('\n')[0], 160)}`.trimEnd() + '\n');
}

function usage(text) { process.stderr.write(`${text}\n${agentUsage}`); return 2; }

export async function agentCommand(argv) {
 const [first, second, ...rest] = argv;
 if (first === 'mcp') return (await import('./mcp-bridge.mjs')).bridge();
 let row, tail = rest;
 if (first === 'tools') { row = { name: 'tools' }; tail = [second, ...rest].filter(item => item !== undefined); }
 else if (first === 'call') {
  if (!/^[a-z][a-z0-9_.]{0,80}$/.test(second ?? '')) return usage(`Name the tool: ${rerInvocation()} business call TOOL [--flag VALUE].`);
  row = { name: `call ${second}`, tool: second };
 } else {
  row = rows[`${first} ${second}`] && { name: `${first} ${second}`, ...rows[`${first} ${second}`] };
  if (!row) return usage(`Unknown command: ${rerInvocation()} business ${first}${second ? ` ${clean(second, 40)}` : ''}.`);
 }
 let parsed;
 try { parsed = await parseArguments(tail, { sender: row.tool === 'mail.sender' }); } catch (error) { if (error instanceof Usage) return usage(error.message); throw error; }
 if (row.tool === 'mail.sender' && !parsed.control.envFile) {
  const message = `A private --env-file is required before issuing a sender. Run ${senderCommand()}.`;
  if (parsed.control.json) process.stdout.write(JSON.stringify({ status: 'refused', message }) + '\n');
  process.stderr.write(message + '\n');
  return 2;
 }
 const out = output(parsed.control.json);
 let state;
 try {
  const connection = await paired();
  state = connection.state;
  // A sealed launcher's pairing folder is a control checked across manager updates.
  // An ordinary tool call must not change it just to renew a short-lived bearer.
  const sessionOnly = first === 'call' && Boolean(process.env.RER_BUSINESS_CREDENTIAL_DIR);
  const session = await mcpClient(connection.api, state, { sessionOnly });
  if (row.name === 'tools') await listTools(session, parsed.control.json);
  else await work(row, parsed, session, out);
  return 0;
 } catch (error) {
  if (error instanceof Usage) return usage(error.message);
  if (row.tool === 'mail.sender') {
   const message = error instanceof SenderCallError ? error.message : 'Could not connect to Business to request a sender. Check this computer’s pairing and connection.';
   if (parsed.control.json) process.stdout.write(JSON.stringify({ status: 'failed', message }) + '\n');
   process.stderr.write(message + '\n');
   return error.exitCode ?? 1;
  }
  if (error instanceof Refused) {
   const text = refusalText(error.data, ownerLink(state));
   if (parsed.control.json) {
    const data = { ...error.data };
    // On a failed call this field belongs to the HTTP transport alone.
    if (first === 'call') delete data.http_status;
    process.stdout.write(redact(JSON.stringify(data)) + '\n');
   }
   process.stderr.write(text + '\n');
   return 1;
  }
  if (first === 'call' && parsed.control.json && error instanceof ApiError && error.callTool === row.tool) {
   process.stdout.write(JSON.stringify({ http_status: error.status }) + '\n');
  }
  process.stderr.write(describe(error) + '\n');
  return error.exitCode ?? 1;
 }
}
