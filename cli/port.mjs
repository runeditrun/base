import { rerInvocation, shared } from './shared.mjs';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { readJson } from '../modules/job-queue/storage.mjs';
import { serversDirectory, stopInstruction } from './server-registry.mjs';
import { refuse } from './errors.mjs';
import { claimPort } from './port-claim.mjs';

export const defaultPort = 8787;

// The first port from `from` that nothing listens on, on any address, and that
// this host can bind, among the next `searchCandidates` ports. Another
// checkout's server may listen on every address, which a bind to 127.0.0.1
// alone does not notice. Only a port in use is skipped; the search never gives
// up for time or load, only after every candidate was refused.
export async function firstFreePort(host, from = defaultPort) {
 return (await searchFree(host, from)).port;
}

// A fresh setup claims the port it chooses until it ends: a setup started at
// the same moment in another checkout finds the claim and takes the next port,
// instead of both choosing one port and the later bind refusing.
export async function claimFreePort(host) {
 return await searchFree(host, defaultPort, port => claimPort(port));
}

async function searchFree(host, from, claim) {
 const { searchPort } = await shared('port-probe.mjs');
 const found = await searchPort({ host, from, verb: 'setup', ...(claim ? { claim } : {}) });
 if (found.port !== undefined) return found;
 throw refuse(`No free port from ${found.range[0]} to ${found.range[1]}: all ${found.tried} ports tried were in use. Stop something that holds one, or run ${rerInvocation()} dev --port PORT with a free port.`);
}

function pidAlive(pid) {
 if (!Number.isSafeInteger(pid) || pid <= 0) return false;
 try { process.kill(pid, 0); return true; }
 catch (error) { return error.code === 'EPERM'; }
}

// Who holds a port: a server another checkout registered (its path and the
// command that stops it), else an active setup operation or earlier local
// process in this checkout, else the process and its working directory.
export async function portHolder(port, host, root, env = process.env, context, observed) {
 const { portListener } = await shared('process-diagnostics.mjs');
 const listener = observed !== undefined ? observed : await portListener(port, ['127.0.0.1', '::1'].includes(host) ? 'localhost' : host, context);
 if (!listener) return undefined;
 const checkout = await realpath(root).catch(() => root);
 const state = await readJson(join(serversDirectory(env), 'state.json'), { running: [] }).catch(() => ({ running: [] }));
 const record = (state.running ?? []).find(item => item.owner?.pid === listener.pid && item.port === port);
 const listenerCwd = listener.cwd ? await realpath(listener.cwd).catch(() => listener.cwd) : undefined;
 const sameCheckout = Boolean(listenerCwd && (listenerCwd === checkout || listenerCwd.startsWith(checkout + '/')));
 let setupOperation;
 if (!record) {
  const active = await readJson(join(checkout, '.wrangler', 'local-operation', 'active.json'), null).catch(() => null);
  if (active?.action === 'setup' && pidAlive(active.pid) && (sameCheckout || active.pid === listener.pid)) setupOperation = active;
 }
 return { ...listener, ...(record ? { server: record, checkout: record.checkout, own: record.checkout === checkout } : {}), ...(setupOperation ? { setupOperation } : {}), sameCheckout };
}

// The refusal for a busy port. For a checkout that wants to move, it names the
// holder and gives the exact command that moves this checkout to a free port.
export async function busyPortMessage({ port, host, root, saved, env = process.env, context, listener }) {
 const { inspectionContext, uncheckedInspection } = await shared('process-diagnostics.mjs');
 context ??= inspectionContext();
 const holder = await portHolder(port, host, root, env, context, listener).catch(error => { if (!uncheckedInspection(error)) throw error; });
 const { localPorts } = await shared('local-ports.mjs');
 if (localPorts(env)) return `Assigned port ${port} is in use on ${host}. Stop its owner or assign this tool a free RER_LOCAL_PORTS block.`;
 // Let the OS select and prove the recovery port by binding it. Optional
 // ownership inspection must never consume the budget for this instruction.
 const socket = createServer();
 let next;
 try {
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen({ host, port: 0, exclusive: true }, resolve); });
  next = socket.address().port;
 } finally { if (socket.listening) await new Promise(resolve => socket.close(resolve)); }
 const move = `\nTo move this checkout to a free port and keep its data, run this in its folder:\n  ${rerInvocation()} dev --port ${next}`;

 const kind = saved ? `Port ${port} is saved for this checkout but is` : `Port ${port} is`;
 if (!holder) return `${kind} still unavailable for binding on ${host} after retrying; no listener was identified. Run ${rerInvocation()} dev or ${rerInvocation()} setup again.${move}`;
 if (holder.own) return `${kind} held by this checkout's own ${holder.server.mode} server for ${holder.checkout} (PID ${holder.pid}). Stop it with: ${stopInstruction(holder.server)}${move}`;
 if (!holder.server && holder.setupOperation) {
  const setupPid = holder.setupOperation.pid;
  const pidNote = setupPid && setupPid !== holder.pid ? `PID ${holder.pid} (${holder.command}), started by rer setup PID ${setupPid}` : `PID ${holder.pid} (${holder.command})`;
  return `${kind} in use by this checkout's setup server (${pidNote}). Stop it with: kill ${holder.pid}, then run: ${rerInvocation()} dev --port ${port}${move}`;
 }
 if (!holder.server && holder.sameCheckout) {
  return `${kind} in use by an earlier local process in this checkout: PID ${holder.pid} (${holder.command}) running in ${holder.cwd}. Stop it with: kill ${holder.pid}, then run: ${rerInvocation()} dev --port ${port}${move}`;
 }
 if (holder.server) return `${kind} in use by the ${holder.server.mode} server for ${holder.checkout} (PID ${holder.pid}). Stop it with: ${stopInstruction(holder.server)}${move}`;
 return `${kind} in use by PID ${holder.pid} (${holder.command})${holder.cwd ? ` running in ${holder.cwd}` : ''}.${move}`;
}
