import { rerInvocation } from '../shared.mjs';
import { rows, families } from './agent-table.mjs';

const verb = name => name.split(' ')[1];
const exits = `Exits 0 done, 1 refused or failed, 2 usage, 3 not built yet, 75 still working when\n--timeout ran out. A verb the owner has not granted this computer prints Business's own reason, which names where the owner grants it;\nwith no reason given, it names Business, under Computers.`;
const flags = `
  --app ID, --installation-id ID   The installed app (from ${rerInvocation()} business installations list)
  --FLAG VALUE                     Any other flag is an argument of the tool: --change-id, --preparation-id,
                                   --domain-id, --request-key, --method, --surface, --hostname, --public-path
                                   (kebab-case becomes snake_case; --change_id is the same flag). A value that starts with { or [ is JSON;
                                   @FILE reads a file. --args JSON gives the whole arguments object;
                                   --args-file PATH reads it from a 0600 file, --args-file - from stdin
  --json                           Print the tool's structuredContent as JSON (progress goes to stderr)
  --wait, --timeout SECONDS, --interval SECONDS
                                   Follow to the end where the verb supports it (default 1800 s, polling every 15 s)
${exits}`;

/** The lines the advanced-commands help adds for the agent verbs. */
export const agentUsage = `
Agent verbs (Usage: ${rerInvocation()} business FAMILY VERB [--flags] [--json])
Act on the company's installed apps from this computer, with no browser. Needs ${rerInvocation()} business connect first.
${Object.entries(rows).map(([name, row]) => `  ${name.padEnd(24)} ${row.about}`).join('\n')}
  tools                    List the tools the Business server offers
  call TOOL [--flags]      Call a tool that has no verb of its own yet (--args-file PATH or - keeps values off the command line)
  call mail.sender --tool NAME --address URL --env-file FILE
                           Install the returned relay settings and key in a private deploy env file (0600)
  mcp                      A local stdio MCP server for Claude Code or Codex: add \`${rerInvocation()} business mcp\` as a server
                           and the agent never handles a token
  change request --app ID "WHAT TO CHANGE" [--wait] [--publish]
                           --wait follows the change to its preview; --publish also publishes it and waits for live
${exits}
`;

const family = name => Object.entries(rows).filter(([key]) => key.split(' ')[0] === name)
 .map(([key, row]) => `  ${verb(key).padEnd(22)} ${row.about}`).join('\n');
const help = name => `Usage: ${rerInvocation()} business ${name} VERB [--flags] [--json]
${family(name)}
${flags}
`;

export const agentHelp = {
 ...Object.fromEntries(families.map(name => [name, help(name)])),
 tools: `Usage: ${rerInvocation()} business tools [--json]
List the tools the Business server offers: name and a one-line description. Use ${rerInvocation()} business call TOOL to call one that has no verb.
`,
 call: `Usage: ${rerInvocation()} business call TOOL [--flag VALUE ...] [--args JSON | --args-file PATH|-] [--json]
Call any Business tool by name, such as installation.status. Flags become the tool's arguments (kebab-case to snake_case; the snake_case spelling is accepted too).
--args-file PATH reads the arguments as a JSON object from a file only you can read (chmod 600; a file group or others can read is refused),
and --args-file - reads it from stdin, so sign-in data and other secrets never sit on a command line or in shell history:
  ${rerInvocation()} business call TOOL --args-file - < args.json
For mail.sender, --env-file FILE is required. rer checks the destination before requesting the sender and saves its settings and key there.
  ${rerInvocation()} business call mail.sender --tool NAME --address URL --env-file FILE
Exits 0 done, 1 refused or failed, 2 usage, 3 not built yet.
`,
 mcp: `Usage: ${rerInvocation()} business mcp
Run a local MCP server on stdin and stdout (newline-delimited JSON-RPC, revision 2025-11-25) that forwards to the Business
MCP. It keeps the short-lived bearer fresh from this computer's pairing, so the agent that starts it never handles a token.
Claude Code: claude mcp add business -- ${rerInvocation({ forExec: true })} business mcp
Codex: add [mcp_servers.business] with command = "sh" and args = ["-c", ${JSON.stringify(`${rerInvocation()} business mcp`)}]
Needs ${rerInvocation()} business connect first. Only protocol messages go to stdout; diagnostics go to stderr.
`,
};
