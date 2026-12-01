import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// Select rer's own pinned tools without promoting their neighbouring programs
// ahead of the caller's PATH. Arbitrary project tools keep normal PATH lookup.
// pnpm and node always run on the Node rer runs on (or the one rer selected),
// never one found on PATH: a seed's test helper that drives rer's commands
// outside a rer command (Playwright started by the workspace's own Node) has no
// pnpm on PATH and may have a different system Node ahead of the workspace's.
export function toolCommand(command, args = [], env = process.env, cwd = process.cwd()) {
 const node = env.RER_NODE_BINARY ?? process.execPath;
 if (command === 'pnpm') {
  const entry = pnpmEntry(env, cwd);
  if (entry) return [node, [entry, ...args]];
 }
 if (command === 'node') return [node, args];
 return [command, args];
}

/** The pnpm entry rer runs for `cwd`: the one a rer command selected (RER_PNPM_ENTRY), else the checkout's pinned
 * pnpm verified in rer's home (RER_HOME, else a .rer-home at or above `cwd`, else ~/.rer: cli/rer-home.mjs's order);
 * undefined when rer holds none (pnpm is then found on PATH, as for any program). */
export function pnpmEntry(env = process.env, cwd = process.cwd()) {
 if (env.RER_PNPM_ENTRY) return env.RER_PNPM_ENTRY;
 const pin = checkoutPnpmPin(cwd);
 if (!pin) return;
 const homes = [];
 if (env.RER_HOME) homes.push(resolve(env.RER_HOME));
 else {
  for (let folder = resolve(cwd); ; folder = dirname(folder)) { homes.push(join(folder, '.rer-home')); if (dirname(folder) === folder) break; }
  homes.push(join(env.HOME || homedir(), '.rer'));
 }
 for (const home of homes) { const entry = verifiedEntry(join(home, 'pnpm', `pnpm-${pin}`), pin); if (entry) return entry; }
}

// The same receipt rer's own install checks (cli/pnpm-runtime.mjs): an entry rer verified, owned by this user and
// writable by no one else, whose bytes still match.
function verifiedEntry(directory, pin) {
 const entry = join(directory, 'bin', 'pnpm.cjs');
 const owned = path => { const stat = lstatSync(path); return !stat.isSymbolicLink() && (!process.getuid || stat.uid === process.getuid()) && !(stat.mode & 0o022); };
 try {
  const record = JSON.parse(readFileSync(join(directory, '.rer-verified.json'), 'utf8'));
  if (record.version !== pin || !owned(directory) || !owned(entry) || !lstatSync(entry).isFile()) return;
  if (createHash('sha256').update(readFileSync(entry)).digest('hex') === record.entrySha256) return entry;
 } catch {}
}

// The exact pnpm the nearest package.json that declares a packageManager pins.
function checkoutPnpmPin(cwd) {
 for (let folder = resolve(cwd); ; folder = dirname(folder)) {
  let declared;
  try { declared = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).packageManager; } catch {}
  if (typeof declared === 'string') return /^pnpm@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+sha\d+\.[0-9a-f]+)?$/.exec(declared)?.[1];
  if (dirname(folder) === folder) return;
 }
}
