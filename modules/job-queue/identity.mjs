import { createServer, createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chmod, unlink } from 'node:fs/promises';
import { processInfo } from './processes.mjs';

export function socketPath(name) {
  const socket = join(tmpdir(), `${name}.sock`);
  // Darwin's TMPDIR can be long; use the short system temporary directory then.
  return Buffer.byteLength(socket) < 100 ? socket : `/tmp/${name}.sock`;
}

// A lifetime nonce supplements Darwin's second-resolution ps start time.
// It also distinguishes two library clients in the same Node process.
export async function identity({ socket, onPhase } = {}) {
  const token = randomUUID(), path = socket ?? socketPath(`rer-job-${token}`);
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
    await chmod(path, 0o600);
    onPhase?.('reading process identity');
    const { title, ...processIdentity } = await processInfo(process.pid);
    return { info: { ...processIdentity, token, socket: path }, close };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}

export async function alive(owner) {
  const current = await processInfo(owner.pid);
  if (!current || current.zombie || current.start !== owner.start) return false;
  try { return await probeIdentity(owner); }
  catch (error) {
    if (['ENOENT', 'ECONNREFUSED'].includes(error.code)) return false;
    if (!['ECONNRESET', 'PROBE_TIMEOUT'].includes(error.code)) throw error;
    // Listener shutdown can reset a probe after the initial PID check, and a
    // busy owner can answer late. Neither proves death: reclaim only a process
    // that is gone; otherwise retain the owner until the next sample.
    const after = await processInfo(owner.pid);
    return Boolean(after && !after.zombie && after.start === owner.start);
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
