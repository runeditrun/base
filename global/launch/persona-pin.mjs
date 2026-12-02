import { rerInvocation } from '../../onboarding/rer-invocation.mjs';
// `rer dev --as` for a checkout whose pinned rer (0.2.123 to 0.2.168)
// always signs the person in with a link bound to them (#rer-persona=), whatever
// its app's entry page reads. A dev layer copied before those links (Vane v0.1.3:
// rer 0.2.158 pinned, Base's operator-auth from before them) shows its page, keeps
// the fragment and never posts it, so that pin's probe waits out its whole budget
// for an exchange that cannot happen. This rer starts or reattaches the app with
// the pin's own plain `dev` (its owner key link, which every layer redeems), then
// signs the person in with its own code: the link that page redeems, proven by
// the same browser probe (the POST to /__dev/key answering 2xx, then the page).
import { spawn } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { requireDevKey } from '../../cli/dev-identity.mjs';
import { devReady } from '../../cli/managed-server.mjs';
import { dispatcher } from '../checkout.mjs';
import { launchDirectory } from './state.mjs';
import { printer } from './render.mjs';

const launcherEntry = fileURLToPath(new URL('../rer.mjs', import.meta.url));

// The pin's dev sends a person-bound link without first reading the entry page.
export async function personaBlindPin(root) {
 const { mode, entry } = dispatcher(root);
 const cli = mode === 'package' ? join(dirname(entry), '../cli') : mode === 'vendored' ? join(root, 'scripts/base-cli/cli') : undefined;
 if (!cli) return false;
 const source = await readFile(join(cli, 'managed-server.mjs'), 'utf8').catch(() => '');
 return source.includes('personaOpenUrl') && !source.includes('entryRedeemsPersona');
}

export async function devAsOnPin(target) {
 const args = target.args.slice(1), at = args.indexOf('--as'), as = args[at + 1], json = args.includes('--json');
 const plain = args.filter((arg, index) => index !== at && index !== at + 1 && arg !== '--json');
 const checkout = await realpath(target.root), here = await realpath(process.cwd()).catch(() => undefined);
 const out = printer({ root: checkout, json, directory: await launchDirectory(checkout), stopHint: `${rerInvocation()} dev --stop${here === checkout ? '' : ` --cwd ${JSON.stringify(checkout)}`}` });
 const started = await plainDev(plain, json);
 if (started.exitCode) return started.exitCode;
 try {
  const dev = await devReady(checkout, started.ready.url, await requireDevKey(checkout), { as }, undefined, undefined, started.log);
  const { ownerOpenUrl, ...ready } = started.ready;
  await out.ready({ ...ready, ...dev }, { log: started.log, pid: started.pid });
  return 0;
 } catch (error) {
  const exitCode = typeof error.exitCode === 'number' ? error.exitCode : 1;
  const message = `${error.message} The app keeps running at ${started.ready.url}.`;
  out.failure({ exitCode, message, event: json ? { version: 1, verb: 'dev', event: 'error', code: error.code ?? 'owner_entry_not_ready', message, exitCode } : undefined });
  return exitCode;
 }
}

// The pin's own detached dev without --as, read as JSON: its progress is
// relayed, its owner link is never printed, and its failure is its own.
async function plainDev(args, json) {
 const child = spawn(process.execPath, [launcherEntry, 'dev', ...args, ...(args.includes('--detach') ? [] : ['--detach']), '--json'], { stdio: ['ignore', 'pipe', 'inherit'], env: process.env });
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
 const code = await new Promise(resolve => child.once('close', (exit, signal) => resolve(exit ?? (signal ? 1 : 0))));
 if (code || !result.ready) return { exitCode: code || 1 };
 return result;
}
