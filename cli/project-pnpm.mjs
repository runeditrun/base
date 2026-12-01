// Resolve the checkout's package manager before its own rer can be loaded.
import { readFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { cachedPnpm, downloadPnpm, preparePnpmShim } from './pnpm-runtime.mjs';
import { missing, RerError } from './errors.mjs';
import { installedRuntime, projectNodePin } from './node-runtime-discovery.mjs';
import { downloadRuntime } from './node-runtime-download.mjs';
import { useProjectStore } from './pnpm-store.mjs';

export async function projectPnpmPin(root) {
 let pkg;
 try { pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')); } catch {}
 const pin = /^pnpm@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+sha\d+\.[0-9a-f]+)?$/.exec(pkg?.packageManager ?? '')?.[1];
 if (!pin) throw missing('This first-party checkout must declare an exact pnpm version in package.json packageManager. Correct that declaration, then rerun rer.');
 return pin;
}
export async function ensureProjectPnpm(root, { env = process.env, signal, report = () => {} } = {}) {
 const pin = await projectPnpmPin(root);
 // Every pnpm this command starts in the checkout links from one store.
 await useProjectStore(root, env);
 const cancellation = new AbortController();
 signal = AbortSignal.any([signal, cancellation.signal].filter(Boolean));
 const handlers = new Map(['SIGINT', 'SIGTERM'].map(name => [name, () => cancellation.abort(name)]));
 for (const [name, handler] of handlers) process.on(name, handler);
 try {
  signal.throwIfAborted();
  const node = await projectNode(root, env, signal);
  let directory = await cachedPnpm(pin, env);
  if (!directory) {
   report(`Fetching pnpm ${pin} for this project; rer keeps it in its own cache.`);
   try { directory = await downloadPnpm(pin, signal, { root, env }); }
   catch (error) {
    if (signal.aborted || error instanceof RerError) throw error;
    throw missing(`pnpm ${pin} could not be fetched (${error.message}). Retry with a working connection.`);
   }
  }
  await preparePnpmShim(directory);
  signal.throwIfAborted();
  const path = (env.PATH ?? '').split(delimiter).filter(part => part !== directory);
  // Prefer this shim for older dispatchers and package scripts that call pnpm
  // by name. Managed commands use the verified entry and exact Node directly.
  env.PATH = [directory, ...path].join(delimiter);
  env.RER_NODE_BINARY = node;
  env.RER_PNPM_ENTRY = join(directory, '..', 'bin', 'pnpm.cjs');
  return env;
 } finally {
  for (const [name, handler] of handlers) process.removeListener(name, handler);
  if (cancellation.signal.aborted) {
   const name = cancellation.signal.reason;
   throw new RerError('cancelled', `Stopped by ${name} after owned children were stopped.`, name === 'SIGINT' ? 130 : 143);
  }
 }
}

async function projectNode(root, env, signal) {
 const version = await projectNodePin(root);
 if (!version || process.versions.node === version) return process.execPath;
 if (env.RER_NODE_AUTO === '0') throw missing(`Node ${version} is required. Run with Node ${version} or enable automatic runtime selection.`);
 try { return await installedRuntime(version, { cwd: root, env }) ?? await downloadRuntime(version, signal); }
 catch (error) {
  if (signal.aborted || error instanceof RerError) throw error;
  throw missing(`Node ${version} is required and could not be acquired (${error.message}). Retry with a working connection.`);
 }
}
