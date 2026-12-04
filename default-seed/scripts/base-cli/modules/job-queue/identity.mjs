import { createServer, createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { chmod, unlink } from 'node:fs/promises';
import { ownStart, pidExists, processInfo, replaced, unverifiedStart } from './processes.mjs';
import { socketPath } from './socket-path.mjs';

let legacyStart;
function compatibleStart() {
  // Older rer versions in the same queue still compare the observed birth.
  // An unavailable lookup leaves their existing sandbox sentinel.
  return legacyStart ??= processInfo(process.pid, { quiet: true }).then(current => current?.start ?? unverifiedStart, error => {
    if (process.platform === 'darwin' && error.processUnread) return unverifiedStart;
    throw error;
  });
}

// The owner writes its own start stamp. The lifetime socket proves which
// owner holds it, including when two clients share one Node process.
export async function identity({ socket, checkout, onPhase } = {}) {
  const token = randomUUID(), path = socket ?? socketPath(`id-${randomUUID()}`, checkout);
  onPhase?.('opening the identity socket');
  // A prober that timed out or exited may close before the answer is written;
  // the prober reports that itself, so the answer's EPIPE or ECONNRESET is dropped.
  const server = createServer(client => { client.on('error', () => {}); client.end(token); });
  const close = async () => {
    await new Promise(resolve => server.close(resolve));
    await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  };
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
  try {
    onPhase?.('securing the identity socket');
    await chmod(path, 0o600);
    return { info: { pid: process.pid, startedAt: ownStart, start: await compatibleStart(), token, socket: path }, close };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}

export async function alive(owner) {
  if (!pidExists(owner.pid)) return false;
  try {
    const holdsSocket = await probeIdentity(owner);
    if (holdsSocket || !owner.pgid) return holdsSocket;
  }
  catch (error) {
    if (!['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'PROBE_TIMEOUT', 'EPERM', 'EACCES'].includes(error.code)) throw error;
  }
  // An unreadable socket can keep a lease occupied but never authenticates
  // it. Reclaim a running job only after independent evidence of departure.
  if (!pidExists(owner.pid)) return false;
  try {
    const current = await processInfo(owner.pid);
    return Boolean(current && !current.zombie && !replaced(owner, current) &&
      !(owner.marker && current.title && !current.title.includes(owner.marker)));
  } catch (error) {
    if (error.processUnread) return true;
    throw error;
  }
}

export function probeIdentity(owner, signal) {
  if (!owner.socket || !owner.token) throw Error('Lease lacks lifetime identity');
  return new Promise((resolve, reject) => {
    const connection = createConnection({ path: owner.socket, signal });
    let body = '';
    connection.setTimeout(3000, () => connection.destroy(Object.assign(Error('Owner identity probe timed out'), { code: 'PROBE_TIMEOUT' })));
    connection.on('data', data => { body += data; if (body.length > 128) connection.destroy(Error('Invalid owner identity')); });
    connection.on('end', () => resolve(body === owner.token));
    connection.on('error', reject);
  });
}
