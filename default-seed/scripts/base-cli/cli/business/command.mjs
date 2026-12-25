import { rerInvocation } from '../shared.mjs';
import { setupCommand } from './setup-command.mjs';
import { scanCommand } from './scan-command.mjs';
import { connect } from './connect.mjs';
import { disconnect, status } from './local-commands.mjs';
import { next, answer, done, token } from './questions.mjs';
import { run } from './supervisor.mjs';
import { describe } from './errors.mjs';
import { identifier, originUrl } from './api.mjs';
import { appAddress, appSignInHelp } from '../app-address.mjs';
import { agentUsage, agentHelp } from './agent-help.mjs';
import { agentFamilies } from './agent-table.mjs';

const usage = `Set up your business: ${rerInvocation()} business connect --business ID
The Business Connect page names the ID.
Business keeps your business name, logo and brand colour together for the apps
that support shared Business settings. Choose what to share in your browser.

Advanced commands (Usage: ${rerInvocation()} business VERB)
  setup --origin URL --session-file FILE
                                 Create the synthetic demo company's Business and its profile
                                 --hosting managed|assisted|self_host (default: managed); --json
  scan [DIR...] [--json]          Names-only local discovery
  connect --business ID [--origin URL] [--timeout SECONDS] [--agent KIND] [--mode desktop]
                                 Print a code and link for the owner to approve in a signed-in browser
                                 Connect carries the Business name into local apps
  run --grant G -- <command> [args...]
                                 Run with an approved scoped credential and report cleanup separately
  cleanup LEASE [--github] [--status]
                                 Retry cleanup or read its safe status (--github: a GitHub grant's lease)
  run [--once]                   Work this computer's tasks: the folder scan the owner allows. Says what
                                 it is doing and what it waits for; applies the owner's choices at each
                                 check-in
  next                           Apply the owner's choices, then return one templated question, the
                                 agent's next step (a Move in step names the seed's Move in page, what the
                                 seed takes and how to export), an owner step with its browser link, or
                                 nothing yet within 60 seconds
  answer ID VENDOR USAGE [CONFIDENCE]
                                 Catalog vendor or none; uses, sells, both, product-dependency
  done ID --note TEXT            Finish a Move in step once the owner has the data in the seed
  token                          MCP headersHelper output; send directly to the MCP client
  status [--json]                Pairing, service, current task and checkpoint
  disconnect                     Revoke this computer, then remove local credentials and additions;
                                 inside an agent sandbox it names the one command that finishes
State lives in $RER_BUSINESS_STATE_DIR when set, otherwise in business/ inside
$RER_HOME when that is set (an agent sandbox: RER_HOME="$PWD/.rer-home" keeps all of
rer in the working folder), otherwise in ~/.rer/business.
The device credential is an atomic 0600 file in a caller-owned 0700 folder that is
not a symlink (unsafe folders are refused): in $RER_BUSINESS_CREDENTIAL_DIR when set,
otherwise in the state folder's credentials folder when RER_BUSINESS_STATE_DIR or
RER_HOME is set (an agent sandbox; the Keychain is never touched). With neither set it is kept in
OS Keychain/Secret Service; where that refuses or is unreachable (a sandbox, a headless
session) it goes to ~/.rer/business/credentials instead, said in one line on stderr.
Names use a digest of origin and Business ID; secrets never enter names or storage diagnostics.
Exit 69 reports a transport problem, including a lost reply.
A sealed launcher must set both directories consistently for every Business invocation,
including its service process. Example private per-session directories:
  umask 077
  business_session_dir="$(mktemp -d)"
  mkdir "$business_session_dir/state" "$business_session_dir/credentials"
  export RER_BUSINESS_STATE_DIR="$business_session_dir/state"
  export RER_BUSINESS_CREDENTIAL_DIR="$business_session_dir/credentials"
${agentUsage}${appSignInHelp}
`;

const verbHelp = {
 ...agentHelp,
 setup: `Usage: ${rerInvocation()} business setup --origin URL --session-file FILE [--hosting managed|assisted|self_host] [--json]
Create the Business for the synthetic demo company in setup-company.json and save
its profile, through the platform's owner routes. It reuses an existing match and
provisions no seeds. If the outcome is unknown, check the Business and profile.
Do not repeat the request. Changes may appear later.

  --origin URL          Platform address to create the Business on.
  --session-file FILE   The signed-in session file Business setup reads: an owned,
                        regular 0600 file containing rer_session=VALUE or
                        __Host-rer_session=VALUE. Symlinks are refused.
                        The session is sent only as the platform Cookie header.
  --confirm-demo        Accepted for compatibility.
  --hosting MODE        managed (default), assisted or self_host.
  --json                Print the JSON receipt (also the default).
  --help, -h            Show this help without reading the session file.
Exits 0 when the Business exists with that profile; 1 with a named {code} on stderr.
${appSignInHelp}
`,
 run: `Usage: ${rerInvocation()} business run --grant G -- <command> [args...]
Run any software command under this paired agent’s explicit deploy action and grant.
The scoped Cloudflare token and account reach only the child environment. A GitHub
grant (its id starts with github-) gives the child GH_TOKEN and GITHUB_TOKEN instead:
push to the approved repositories only, for at most an hour. Ambient Cloudflare and
GitHub credential variables never reach the child. Output is masked. On stderr,
rer reports the command outcome and then the result of credential cleanup.
An unconfirmed or missing cleanup result leaves the lease state unknown,
even when the command exits 0. Cleanup does not change the child’s exit status.
Check the requested lease with business cleanup LEASE --status (add --github for GitHub).
Never repeat a child command to establish what happened.
Before starting, stderr shows the credential's UTC expiry and minutes remaining
(rounded up). At expiry rer interrupts the command and reports its exit code or
terminating signal (normally SIGTERM, shell status 143). A child that handles
expiry keeps its own code. A signal sent to rer can still terminate rer after cleanup.
A refused exchange starts nothing and exits 1. When Business says why (a pending
grant's gap), stderr prints it on one line after "Not started:".

Usage: ${rerInvocation()} business run [--once]
Work this computer's tasks (the folder scan the owner allows) and check in every
25 seconds until stopped. Steps for this computer's agent, such as a seed's Move in,
are shown by ${rerInvocation()} business next. --once returns after one check-in.
Exits 0 completed, idle or waiting for the owner; 1 failed; 2 usage.
`,
 connect: `Usage: ${rerInvocation()} business connect --business ID [--origin URL] [--timeout SECONDS] [--agent KIND] [--mode desktop]
Pair this computer with a Business. Prints a code and a link: the owner opens the
link in a signed-in browser, checks the code and approves. Waits for that (up to
the code's 10 minutes), then keeps the device credential in an atomic 0600 file in a
caller-owned 0700 folder: RER_BUSINESS_CREDENTIAL_DIR when set, otherwise the
credentials folder of the state folder when RER_BUSINESS_STATE_DIR or RER_HOME is
set (in an agent sandbox, RER_HOME="$PWD/.rer-home"). With neither, it uses
OS Keychain/Secret Service, or ~/.rer/business/credentials (said in one line) where
that refuses or is unreachable. Keep both variables consistent across all Business
invocations, including the service process.
  --business ID      The Business to join; the Connect prompt names it.
  --origin URL       Business platform address (default: ${appAddress}).
  --timeout SECONDS  Wait at most this long, then exit 75 with the pairing kept;
                     run the same command again to keep waiting (same code).
                     It asks first whether the owner approved meanwhile, and
                     prints the code only while the pairing still waits.
  --mode desktop     Install the helper for the owner’s selected local agent.
  --agent KIND       The agent that answers for this computer: claude, codex,
                     pool (a starter's mixed agent pool) or other. Default: the
                     agent running this command; refused when both mark it.
Exits 0 connected, 1 ended (refused, expired or failed), 2 usage, 69 transport
failure, 75 still waiting. If a reply was lost, check the computer in Business
settings. The request may have taken effect. Do not repeat it.
`,
 token: `Usage: ${rerInvocation()} business token
Print an MCP Authorization header object for this computer's paired Business.
Send this headersHelper output directly to the MCP client; it contains a credential.
Requires an existing pairing: ${rerInvocation()} business connect --business ID (the Connect page names the ID).
`,
};

export async function businessCommand(argv) {
 if (argv[0] === 'run' && argv[1] === '--grant' || argv[0] === 'cleanup') {
  try { const commands = await import('./run-grant.mjs'); return await (argv[0] === 'cleanup' ? commands.cleanupCommand(argv.slice(1)) : commands.grantCommand(argv.slice(1))); }
  catch (error) { process.stderr.write(describe(error) + '\n'); return 1; }
 }
 if (Object.hasOwn(verbHelp, argv[0]) && argv.some(arg => ['--help', '-h'].includes(arg))) { process.stdout.write(verbHelp[argv[0]]); return 0; }
 if (argv[0] === 'setup') return setupCommand(argv.slice(1));
 if (agentFamilies.has(argv[0])) return (await import('./agent-verbs.mjs')).agentCommand(argv);
 if (!argv.length || argv[0] !== 'scan' && argv.some(arg => ['--help', '-h'].includes(arg))) { process.stdout.write(usage); return 0; }
 if (argv[0] === 'scan') return scanCommand(argv);
 try {
  const [verb, ...args] = argv;
  if (verb === 'connect') {
   const options = {};
   for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    if (!['--origin', '--business', '--timeout', '--agent', '--mode'].includes(name) || !args[index + 1] || args[index + 1].startsWith('--') || Object.hasOwn(options, name.slice(2))) return invalid();
    options[name.slice(2)] = args[index + 1];
   }
   if (options.mode !== undefined && options.mode !== 'desktop') return invalid();
   if (options.agent !== undefined && !['claude', 'codex', 'pool', 'other'].includes(options.agent)) return invalid();
   if (options.timeout !== undefined) {
    if (!/^\d{1,3}$/.test(options.timeout) || Number(options.timeout) > 900) return invalid();
    options.timeout = Number(options.timeout);
   }
   try {
    if (options.business !== undefined) identifier(options.business);
    if (options.origin !== undefined && options.business !== undefined) originUrl(options.origin);
   } catch { return invalid(); }
   if (options.origin !== undefined && options.business === undefined) originUrl(options.origin);
   await connect(options);
  } else if (verb === 'done' && args.length === 3) await done(...args);
  else if (verb === 'answer' && [3, 4].includes(args.length)) await answer(...args);
  else if (verb === 'run' && (!args.length || args.length === 1 && args[0] === '--once')) await run({ once: args[0] === '--once' });
  else if (verb === 'status' && args.length === 1 && args[0] === '--json') await status({ json: true });
  else if (verb === 'disconnect' && args.length === 2 && args[0] === '--origin') await disconnect(args[1]);
  else if (!args.length && ['next','token','status','disconnect'].includes(verb)) await ({ next, token, status, disconnect })[verb]();
  else return invalid();
  return 0;
 } catch (error) {
  // Name the cause: the server's reason, the local cause or this CLI's own
  // explanation. Bearers are redacted from every message.
  process.stderr.write(describe(error) + '\n'); return error?.exitCode ?? 1;
 }
}
function invalid() { process.stderr.write(usage); return 2; }
