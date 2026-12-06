// Pins 0.2.156 through 0.2.158 bind their job policy socket in TMPDIR whenever the jobs folder path is long. Under a
// long TMPDIR that path passes the socket limit (104 bytes on macOS): Node binds it truncated and the chmod after
// listen fails ENOENT, so the command stops. This is the pin's own callerPolicy, with its own queue modules, and this
// launcher's socket placement: the jobs folder, else rer's short private rer-<uid> folder.
import { createServer, createConnection } from 'node:net';
import { chmod, mkdir, unlink } from 'node:fs/promises';
import { unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { socketPath } from '../../modules/job-queue/socket-path.mjs';

const queue = new URL('.', new URL(import.meta.url).searchParams.get('pinned')).href;
const { jobsDirectory } = await import(new URL('config.mjs', queue).href);
const { identity, alive } = await import(new URL('identity.mjs', queue).href);
const { descendantOf } = await import(new URL('membership.mjs', queue).href);

async function inherited(value) {
 if (!value) return null;
 try {
  const claim = JSON.parse(value);
  if (!await alive(claim.owner) || !await descendantOf(claim.owner.pid)) return null;
  return await new Promise((resolve, reject) => {
   const socket = createConnection(claim.path); let text = '';
   socket.setTimeout(3000, () => socket.destroy(Error('Policy probe timed out')));
   socket.on('data', data => { text += data; if (text.length > 4096) socket.destroy(); });
   socket.on('error', reject);
   socket.on('end', () => { try { const policy = JSON.parse(text); resolve(policy.token === claim.token ? policy : null); } catch { resolve(null); } });
  });
 } catch { return null; }
}

export async function callerPolicy(env = process.env) {
 const value = env.RER_JOB_POLICY, policy = await inherited(value);
 if (policy) return { ci: policy.ci, environment: { RER_JOB_POLICY: value }, close: async () => {} };
 const lifetime = await identity(), token = randomUUID();
 const jobs = jobsDirectory(env), path = socketPath(`rer-policy-${token}`, jobs);
 if (dirname(path) === jobs) await mkdir(jobs, { recursive: true, mode: 0o700 });
 const gone = () => { try { unlinkSync(path); } catch {} };
 const ci = !value && env.CI === 'true';
 const server = createServer(socket => { socket.on('error', () => {}); socket.end(JSON.stringify({ token, ci })); });
 const close = async () => {
  try {
   if (server.listening) {
    await new Promise(resolve => server.close(resolve));
    await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
   }
  } finally { process.off('exit', gone); await lifetime.close(); }
 };
 try {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
  process.once('exit', gone);
  await chmod(path, 0o600);
  return { ci, environment: { RER_JOB_POLICY: JSON.stringify({ path, token, owner: lifetime.info }) }, close };
 } catch (error) {
  await close().catch(() => {});
  throw error;
 }
}
