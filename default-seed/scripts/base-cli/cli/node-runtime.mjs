import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { constants } from 'node:os';
import { dirname, delimiter } from 'node:path';
import { projectNodePin, installedRuntime } from './node-runtime-discovery.mjs';
import { downloadRuntime } from './node-runtime-download.mjs';
import { missing, RerError } from './errors.mjs';
import { nodeCache } from './node-runtime-cache.mjs';
import { checkoutArgs } from './parse.mjs';
import { managedDeployIpc, relayDeployLease } from './renewal-relay.mjs';

export async function selectNodeRuntime(options, argv, out) {
 // Inspection keeps its read-only contract, and stop works without tool setup.
 if (['describe', 'check', 'doctor'].includes(options.verb) || options.stop) return undefined;
 // Keep the checkout that declared the pin across a potentially slow runtime fetch.
 const root = await realpath(options.cwd).catch(error => {
  if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
 });
 if (!root) return undefined;
 const version = await projectNodePin(root);
 if (!version || process.versions.node === version) return undefined;
 // rer's one locked fetch is the repair: siblings wait for it and share its verified copy.
 if (process.env.RER_NODE_AUTO === '0') throw missing(`Node ${version} is required; automatic selection is disabled by RER_NODE_AUTO=0. Unset RER_NODE_AUTO and run the command again (rer fetches one verified copy into its home that every checkout shares), or put Node ${version} first on PATH.`);
 const cancellation = new AbortController();
 let termination, child, closeRelay;
 const handlers = new Map(['SIGINT', 'SIGTERM'].map(signal => [signal, () => {
  termination = signal; cancellation.abort(); if (child) child.kill(signal);
 }]));
 for (const [signal, handler] of handlers) process.on(signal, handler);
 try {
  let source;
  let binary = await installedRuntime(version, { cwd: root, report: from => { source = from; } });
  if (termination) return { exitCode: termination === 'SIGINT' ? 130 : 143 };
  if (!binary) {
   if (!options.json) out.human(`Fetching Node ${version} from nodejs.org into ${nodeCache()}.`);
   try { binary = await downloadRuntime(version, cancellation.signal); }
   catch (error) {
    if (termination) return { exitCode: termination === 'SIGINT' ? 130 : 143 };
    if (error instanceof RerError) throw error;
    const reason = /unavailable on this platform/.test(error.message) ? error.message : /checksum/.test(error.message) ? 'Official release checksum verification failed.' : `The exact official release could not be acquired: ${error.message}`;
    throw missing(`Node ${version} is required. ${reason} With access to nodejs.org, run the same command again: rer fetches one verified copy that every checkout shares. Or put Node ${version} first on PATH (rer also finds nvm, fnm, Volta and Homebrew installs).`);
   }
  }
  const message = `Using project Node ${version} (current Node ${process.versions.node})${source ? `, reused from ${source}` : ''}.`;
  if (options.json) out.event('node-selection', { versionSelected: version, previousVersion: process.versions.node, message });
  else out.human(message);
  const relay = managedDeployIpc(options);
  child = spawn(binary, [...process.execArgv, '--', process.argv[1], ...checkoutArgs(argv, options, root)], {
   cwd: process.cwd(), stdio: relay ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit',
   env: { ...process.env, RER_NODE_BINARY: binary, PATH: [process.env.PATH, dirname(binary)].filter(value => value !== undefined).join(delimiter) },
  });
  if (relay) closeRelay = relayDeployLease(child);
  const result = await new Promise((resolve, reject) => {
   child.once('error', reject);
   child.once('exit', (code, signal) => resolve({ exitCode: code ?? (signal && constants.signals[signal] ? 128 + constants.signals[signal] : 1) }));
  });
  return result;
 } finally {
  closeRelay?.();
  for (const [signal, handler] of handlers) process.off(signal, handler);
 }
}
