import { rerInvocation } from '../onboarding/rer-invocation.mjs';
// rer run SCRIPT [ARGS]: `pnpm run SCRIPT ARGS` in a checkout, with the pnpm
// and Node it pins. rer keeps both in its own cache, off PATH, so a project's
// documented `pnpm run ...` works as `rer run ...` right after rer install.
// --silent drops pnpm's "> package@version script" banner; the script's own output and errors stay.
// A script that runs Playwright gets the checkout's browser first, on first need.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { constants } from 'node:os';
import { join, resolve } from 'node:path';
import { locate } from './checkout.mjs';
import { shared } from '../cli/shared.mjs';

export const runUsage = `Usage: ${rerInvocation()} run [--cwd DIR] [SCRIPT [ARGS...]]
       ${rerInvocation()} run [--cwd DIR] --script FILE [ARGS...]
Runs a package.json script of this checkout as pnpm run SCRIPT ARGS would, with the
pnpm and Node the checkout pins (rer keeps them off PATH). Without SCRIPT it lists
the scripts. Where a project's docs say pnpm run X -- ARGS, run ${rerInvocation()} run X -- ARGS.
With --script, runs a JavaScript file with the Node running rer, including the
installer's private runtime. No checkout or package manager is needed. FILE is
relative to the current folder (or --cwd DIR); remaining arguments go to the file.
`;

export async function runScript(args) {
 let cwd;
 if (['--help', '-h'].includes(args[0])) { process.stdout.write(runUsage); return 0; }
 if (args[0] === '--cwd') {
  cwd = args[1];
  if (!cwd?.trim() || cwd.startsWith('-')) { process.stderr.write(`A folder is required for --cwd.\n${runUsage}`); return 2; }
  args = args.slice(2);
 }
 if (args[0] === '--script') {
  const file = args[1];
  if (!file?.trim() || file.startsWith('-')) { process.stderr.write(`A file is required for --script.\n${runUsage}`); return 2; }
  return runChild(process.execPath, ['--', resolve(cwd ?? '.', file), ...args.slice(2)], cwd ?? process.cwd());
 }
 const target = locate(cwd ? ['run', '--cwd', cwd] : ['run']);
 if (!target.root || !['first-party', 'independent'].includes(target.profile)) {
  process.stderr.write(`${rerInvocation()} run runs inside a checkout: a folder with OPERATIONS.json at or above this one, or --cwd DIR.\n`);
  return 2;
 }
 let scripts = {};
 try { scripts = JSON.parse(await readFile(join(target.root, 'package.json'), 'utf8')).scripts ?? {}; } catch {}
 // pnpm run --silent hides pnpm's own missing-script error, so say it here, before any pnpm is fetched or spawned.
 if (args[0] && !args[0].startsWith('-') && !Object.hasOwn(scripts, args[0])) {
  process.stderr.write(`No script named ${args[0]} in this checkout. Scripts: ${Object.keys(scripts).join(', ') || '(none)'}\n`);
  return 2;
 }
 const { ensureProjectPnpm } = await import('../cli/project-pnpm.mjs');
 const { RerError } = await import('../cli/errors.mjs');
 try {
  await ensureProjectPnpm(target.root, { report: text => process.stderr.write(text + '\n') });
 } catch (error) { if (!(error instanceof RerError)) throw error; process.stderr.write(error.message + '\n'); return error.exitCode; }
 if (args[0] && /\bplaywright\b/.test(scripts[args[0]] ?? '')) {
  const code = await (await import('./browser-runtime.mjs')).browserPreflight(target.root, ['run', ...(scripts[args[0]].match(/--(?:headed|debug)\b/g) ?? []), ...args.slice(1)]);
  if (code !== undefined) return code;
 }
 const { toolCommand } = await shared('tool-command.mjs');
 const [program, parameters] = toolCommand('pnpm', ['run', '--silent', ...args], process.env);
 return runChild(program, parameters, target.root);
}

export const pnpmUsage = `Usage: ${rerInvocation()} pnpm [--cwd DIR | --dir DIR | -C DIR] ARGS...
Runs the pnpm this checkout pins, under the Node it pins, with the pnpm store its
dependencies are linked from, so a pin update or an added package never meets
ERR_PNPM_UNEXPECTED_STORE, and never Corepack's pnpm. Where a project's docs say pnpm ARGS, run
${rerInvocation()} pnpm ARGS; to move the rer pin: ${rerInvocation()} pnpm add -D -E @runeditrun/rer@VERSION.
`;

export async function runPnpm(args) {
 let cwd;
 if (!args.length || ['--help', '-h'].includes(args[0])) { process.stdout.write(pnpmUsage); return args.length ? 0 : 2; }
 // pnpm's own --dir DIR (-C DIR, --dir=DIR) names the checkout too: from a parent folder a bare pnpm --dir takes
 // Corepack's latest pnpm, not the checkout's pin (walk f: Gauge and Blotter, MODULE_NOT_FOUND for pnpm 12).
 const end = args.indexOf('--'), flag = args.findIndex((value, index) => (end < 0 || index < end) && ['--cwd', '--dir', '-C'].includes(value) || /^--dir=/.test(value));
 if (flag >= 0) {
  const inline = /^--dir=/.test(args[flag]);
  cwd = inline ? args[flag].slice(6) : args[flag + 1];
  if (!cwd?.trim() || cwd.startsWith('-')) { process.stderr.write(`A folder is required for ${inline ? '--dir' : args[flag]}.\n${pnpmUsage}`); return 2; }
  args = [...args.slice(0, flag), ...args.slice(flag + (inline ? 1 : 2))];
 }
 const target = locate(cwd ? ['pnpm', '--cwd', cwd] : ['pnpm']);
 if (!target.root || !['first-party', 'independent'].includes(target.profile)) {
  process.stderr.write(`${rerInvocation()} pnpm runs inside a checkout: a folder with OPERATIONS.json at or above this one, or --cwd DIR.\n`);
  return 2;
 }
 const { ensureProjectPnpm } = await import('../cli/project-pnpm.mjs');
 const { RerError } = await import('../cli/errors.mjs');
 try { await ensureProjectPnpm(target.root, { report: text => process.stderr.write(text + '\n') }); }
 catch (error) { if (!(error instanceof RerError)) throw error; process.stderr.write(error.message + '\n'); return error.exitCode; }
 const { toolCommand } = await shared('tool-command.mjs');
 const [program, parameters] = toolCommand('pnpm', args, process.env);
 const started = Date.now(), result = await runChild(program, parameters, target.root, { detail: true });
 if (result.signal || result.code === 137) {
  // A killed package manager prints nothing of its own: name it, its Node, the signal and the next step.
  const { packageManagerDeath } = await shared('package-manager-death.mjs');
  const rerun = `${rerInvocation()} ` + ['pnpm', ...(cwd ? ['--cwd', cwd] : []), ...args].map(value => /^[A-Za-z0-9_./~@=:+-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`).join(' ');
  process.stderr.write(packageManagerDeath({ command: `pnpm ${args[0]}`, signal: result.signal, exitCode: result.code, elapsedMs: Date.now() - started, rerun }).join('\n') + '\n');
 }
 return result.exitCode;
}

async function runChild(program, parameters, cwd, { detail = false } = {}) {
 const child = spawn(program, parameters, { cwd, env: process.env, stdio: 'inherit' });
 const forward = new Map(['SIGINT', 'SIGTERM', 'SIGHUP'].map(signal => [signal, () => child.kill(signal)]));
 for (const [signal, handler] of forward) process.on(signal, handler);
 try {
  return await new Promise((resolve, reject) => {
   child.once('error', reject);
   child.once('exit', (code, signal) => { const exitCode = code ?? 128 + (constants.signals[signal] ?? 0); resolve(detail ? { exitCode, code, signal } : exitCode); });
  });
 } finally { for (const [signal, handler] of forward) process.off(signal, handler); }
}
