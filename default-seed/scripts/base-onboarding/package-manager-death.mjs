// A package manager that dies by a signal prints nothing of its own (a shell
// shows only "Killed: 9"). Name what died: the package manager's path, the
// Node running it and the signal; say whether it looks like a sandbox's kill or
// host memory pressure; and give the one command to try next.
import { spawnSync } from 'node:child_process';
import { accessSync, constants as files, readFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { delimiter, join } from 'node:path';
import { rerInvocation } from './rer-invocation.mjs';
import { pnpmEntry } from './tool-command.mjs';

const outOfMemory = /out of memory|heap limit|ENOMEM|Cannot allocate memory/i;
const quote = value => /^[A-Za-z0-9_./~@=:+-]+$/.test(value) ? value : `'${String(value).replaceAll("'", "'\\''")}'`;

function onPath(name, env) {
 for (const directory of (env.PATH ?? '').split(delimiter)) {
  if (!directory) continue;
  try { accessSync(join(directory, name), files.X_OK); return join(directory, name); } catch {}
 }
}

// The pnpm a spawn of `pnpm` starts with ENV, and the Node that runs it:
// rer's verified entry (toolCommand's choice), rer's cache shim (RER_NODE_BINARY,
// else node on PATH; an older shim names its Node: exec 'NODE' 'ENTRY'), or a
// script whose `#!/usr/bin/env node` takes the first node on PATH.
export function packageManagerRuntime(env = process.env) {
 const entry = pnpmEntry(env);
 if (entry) return { pnpm: entry, node: env.RER_NODE_BINARY ?? process.execPath };
 const pnpm = onPath('pnpm', env);
 let head = '';
 try { head = readFileSync(pnpm, 'utf8').slice(0, 2048); } catch {}
 const node = /^exec '([^']+)'/m.exec(head)?.[1] ?? (head.includes('${RER_NODE_BINARY:-node}') ? env.RER_NODE_BINARY ?? onPath('node', env) : /^#!.*\bnode\b/.test(head) ? onPath('node', env) : undefined);
 return { pnpm, node };
}

function memoryPressure() {
 if (process.platform === 'darwin') {
  const level = Number(spawnSync('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { encoding: 'utf8', timeout: 2000 }).stdout);
  return { 1: 'normal', 2: 'warning', 4: 'critical' }[level];
 }
 try { if (/^oom_kill [1-9]/m.test(readFileSync('/sys/fs/cgroup/memory.events', 'utf8'))) return 'critical'; } catch {}
 return freemem() / totalmem() < 0.05 ? 'warning' : 'normal';
}

/** Lines explaining a package manager stopped by SIGNAL (or exit 137); undefined when it was not. */
export function packageManagerDeath({ command = 'pnpm', signal, exitCode, elapsedMs, output = '', env = process.env, rerun = `the same ${rerInvocation()} command` }) {
 const stopped = signal ?? (exitCode === 137 ? 'SIGKILL' : undefined);
 if (!stopped) return undefined;
 const { pnpm, node } = packageManagerRuntime(env);
 const started = node ? spawnSync(node, ['--version'], { encoding: 'utf8', timeout: 5000 }) : undefined;
 const nodeLine = !node ? 'the package manager\'s own'
  : started.signal ? `${node} (it is killed by ${started.signal} even when started on its own)`
  : `${node} (${started.stdout?.trim() || 'it did not report a version'})`;
 const after = Number.isFinite(elapsedMs) ? ` ${(elapsedMs / 1000).toFixed(1)} s after it started` : '';
 let looks, next;
 if (stopped !== 'SIGKILL') { looks = `${stopped} came from outside rer: a timeout, a supervisor or a person stopping it.`; next = rerun; }
 else if (outOfMemory.test(output)) { looks = 'host memory pressure: its own output says it ran out of memory.'; next = `stop other heavy jobs, then run ${rerun}`; }
 else if (started?.signal) { looks = 'a sandbox or code-signing policy: this computer kills that Node as soon as it starts, so it is not memory pressure.'; next = `${quote(node)} --version outside the sandbox (or approve ${rerun} to run outside it)`; }
 else {
  const pressure = memoryPressure();
  if (pressure === 'warning' || pressure === 'critical') { looks = `host memory pressure: there is no out-of-memory text, but this computer's memory pressure is ${pressure} now.`; next = `stop other heavy jobs, then run ${rerun}`; }
  else { looks = `a sandbox or supervisor kill: exit 137 with no out-of-memory text${Number.isFinite(elapsedMs) && elapsedMs < 5000 ? ', within seconds of starting,' : ''} while memory pressure is ${pressure ?? 'unknown'}.`; next = `${rerun} with the sandbox's approval to run outside it`; }
 }
 return [
  `${command} was stopped by ${stopped}${exitCode != null ? ` (exit ${exitCode})` : ''}${after}.`,
  `Package manager: ${pnpm ?? 'no pnpm on PATH'}`,
  `Node: ${nodeLine}`,
  `Looks like ${looks}`,
  `Next: ${next}`,
 ];
}
