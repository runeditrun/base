import { open } from 'node:fs/promises';
import { rerInvocation } from './shared.mjs';
import { invalid, refuse } from './errors.mjs';
import { serverRegistry, serverStatus } from './server-registry.mjs';

const tailBytes = 4 * 1024 * 1024;

// The end of what the app of this checkout has printed since it started. The
// running server names its own log, so this takes no lock and stops nothing.
export async function serverLog(project, options, out) {
 if (options.lines !== undefined && !/^[1-9][0-9]{0,5}$/.test(options.lines)) throw invalid('--lines takes a number of lines from 1 to 999999.');
 const registry = await serverRegistry(project.root);
 try {
  const record = await registry.running();
  if (!record) throw refuse(`No app runs from ${registry.checkout}. Start it with ${rerInvocation()} dev; ${rerInvocation()} logs then shows what it prints.`);
  const { startupLog: path } = await serverStatus(record);
  if (!path) throw refuse(`The app of ${registry.checkout} is still starting and has no log yet. Run ${rerInvocation()} logs again in a moment.`);
  const text = await tail(path, Number(options.lines ?? 200));
  if (options.json) out.event('log', { mode: record.mode, url: record.url, path, text });
  else { out.progress(`${record.mode} ${record.url ?? '(starting)'}: the end of ${path}\n`); if (text) out.human(text); }
 } finally { await registry.close(); }
}

async function tail(path, lines) {
 const file = await open(path, 'r');
 try {
  const { size } = await file.stat(), length = Math.min(size, tailBytes), buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, size - length);
  const all = buffer.toString('utf8', 0, bytesRead).replace(/\n$/, '').split('\n');
  // A part of a line that started before the bytes read is left out.
  return (size > length ? all.slice(1) : all).slice(-lines).join('\n');
 } finally { await file.close(); }
}
