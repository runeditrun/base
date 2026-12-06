import { rerInvocation } from '../../onboarding/rer-invocation.mjs';
import { createCommands } from '../../onboarding/commands.mjs';
// `rer dev --as` for a checkout whose pinned rer (0.2.123 to 0.2.168)
// always signs the person in with a link bound to them (#rer-persona=), whatever
// its app's entry page reads. A dev layer copied before those links (Vane v0.1.3:
// rer 0.2.158 pinned, Base's operator-auth from before them) shows its page, keeps
// the fragment and never posts it, so that pin's probe waits out its whole budget
// for an exchange that cannot happen. This rer starts or reattaches the app with
// the pin's own plain `dev` (its owner key link, which every layer redeems), then
// signs the person in with its own code: the link that page redeems, proven by
// the same browser probe (the POST to /__dev/key answering 2xx, then the page).
// That probe runs this rer's Playwright lookup, which reads only the checkout's
// own node_modules. The pin's start may have proven its owner link with another
// Playwright found above the checkout or on NODE_PATH (a Cloud image's older
// browser), so this command provisions the checkout's browser itself, as a
// fresh start does, before it signs anyone in.
import { spawn } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { constants } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { requireDevKey } from '../../cli/dev-identity.mjs';
import { devReady } from '../../cli/managed-server.mjs';
import { dispatcher } from '../checkout.mjs';
import { launchDirectory } from './state.mjs';
import { printer } from './render.mjs';

const launcherEntry = fileURLToPath(new URL('../rer.mjs', import.meta.url));
const signalExit = signal => 128 + (constants.signals[signal] ?? 0);

// The pin's dev sends a person-bound link without first reading the entry page,
// for a seed that declares devIdentity (without it the pin refuses --as itself).
export async function personaBlindPin(root) {
 const { mode, entry } = dispatcher(root);
 const cli = mode === 'package' ? join(dirname(entry), '../cli') : mode === 'vendored' ? join(root, 'scripts/base-cli/cli') : undefined;
 if (!cli) return false;
 const source = await readFile(join(cli, 'managed-server.mjs'), 'utf8').catch(() => '');
 if (!source.includes('personaOpenUrl') || source.includes('entryRedeemsPersona')) return false;
 const { resolveProject } = await import(pathToFileURL(join(cli, 'project.mjs')).href);
 return Boolean((await resolveProject(root)).adapter?.devIdentity);
}

export async function devAsOnPin(target) {
 const args = target.args.slice(1), at = args.indexOf('--as'), as = args[at + 1], json = args.includes('--json');
 const plain = args.filter((arg, index) => index !== at && index !== at + 1 && arg !== '--json');
 const checkout = await realpath(target.root), here = await realpath(process.cwd()).catch(() => undefined);
 const directory = await launchDirectory(checkout);
 const out = printer({ root: checkout, json, directory, stopHint: `${rerInvocation()} dev --stop${here === checkout ? '' : ` --cwd ${JSON.stringify(checkout)}`}` });
 // A stop reaches the pin's dev while it runs, then this command's own probe.
 const stopping = new AbortController();
 let child, stoppedBy;
 const handlers = ['SIGINT', 'SIGTERM'].map(name => [name, () => { stoppedBy ??= name; child?.kill(name); stopping.abort(); }]);
 for (const [name, handler] of handlers) process.on(name, handler);
 let heartbeat;
 try {
  const started = await plainDev(plain, json, spawned => { child = spawned; });
  if (started.exitCode) return started.exitCode;
  out.phase({ phase: 'sign-in', message: `signing in as ${as}` });
  heartbeat = setInterval(() => out.heartbeat(), 1000);
  let store;
  try {
   // Its download output stays in the launch's private log.
   store = await createCommands(directory, { logs: [], step: `Signing in as ${as}` }, { logName: 'persona-browser.log', terminal: text => { for (const line of text.split('\n')) if (line.trim()) out.phase({ phase: 'note', message: line.trim() }); } });
   store.setCommandSignal(stopping.signal);
   const dev = await devReady(checkout, started.ready.url, await requireDevKey(checkout), { as }, stopping.signal, store, started.log);
   const { ownerOpenUrl, ...ready } = started.ready;
   await out.ready({ ...ready, openUrl: dev.openUrl, signedInAs: dev.signedInAs }, { log: started.log, pid: started.pid });
   return 0;
  } catch (error) {
   if (stoppedBy) return signalExit(stoppedBy);
   const exitCode = typeof error.exitCode === 'number' ? error.exitCode : 1, running = ` The app keeps running at ${started.ready.url}.`;
   const message = error.message + running;
   out.failure({ exitCode, message, ...(error.humanMessage ? { humanMessage: error.humanMessage + running } : {}),
    ...(json ? { event: { version: 1, verb: 'dev', event: 'error', code: error.code ?? 'owner_entry_not_ready', message, exitCode } } : {}) });
   return exitCode;
  } finally { await store?.closeCommands(); }
 } finally {
  clearInterval(heartbeat);
  for (const [name, handler] of handlers) process.off(name, handler);
 }
}

// The pin's own detached dev without --as, read as JSON: its progress is
// relayed, its owner link is never printed, and its failure is its own.
async function plainDev(args, json, spawned) {
 const child = spawn(process.execPath, [launcherEntry, 'dev', ...args, ...(args.includes('--detach') ? [] : ['--detach']), '--json'], { stdio: ['ignore', 'pipe', 'inherit'], env: process.env });
 spawned(child);
 const result = {};
 createInterface({ input: child.stdout }).on('line', line => {
  let event; try { event = JSON.parse(line); } catch {}
  if (event?.event === 'ready') { result.ready = event; return; }
  if (event?.event === 'server') { result.pid = event.pid; result.log = event.log; return; }
  if (json) process.stdout.write(line + '\n');
  else if (event?.event === 'progress') process.stderr.write(`rer dev: ${event.message}\n`);
  else if (event?.event === 'error') process.stderr.write(`${event.message}\n`);
  else if (!event) process.stderr.write(line + '\n');
 });
 const { code, signal } = await new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));
 if (signal) return { exitCode: signalExit(signal) };
 if (code) return { exitCode: code };
 if (!result.ready) { process.stderr.write("The checkout's dev launcher finished without announcing the app as ready.\n"); return { exitCode: 1 }; }
 return result;
}
