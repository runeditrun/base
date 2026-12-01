import { mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// One acquisition per pinned runtime and cache folder at a time. Sibling
// checkouts under one rer home (five builds of one Node pin) wait on the live
// download instead of each racing its own time limit: the limit starts only
// once a command holds the lock, and a waiter is never cut while the holder's
// heartbeat is fresh. A holder that died (its PID gone, or no heartbeat for
// 30 s) leaves the lock to the next waiter. No process table is read, so this
// also works inside an agent sandbox that refuses ps.
const beatMs = 2000, staleMs = 30000, pollMs = 500;
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

export async function withAcquisitionLock(cache, name, { signal, waiting = () => {} } = {}, body) {
 const lock = join(cache, `.acquire-${name}`), owner = join(lock, 'owner.json');
 let told = false;
 for (;;) {
  signal?.throwIfAborted();
  try { await mkdir(lock, { mode: 0o700 }); break; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  let holder, beat;
  try { holder = JSON.parse(await readFile(owner, 'utf8')); } catch {}
  try { beat = (await stat(lock)).mtimeMs; } catch { continue; }
  if ((holder && !alive(holder.pid)) || Date.now() - beat > staleMs) { await rm(lock, { recursive: true, force: true }); continue; }
  if (!told) { told = true; waiting(holder); }
  await delay(pollMs, undefined, signal ? { signal } : undefined);
 }
 await writeFile(owner, JSON.stringify({ pid: process.pid, started: new Date().toISOString() }) + '\n', { mode: 0o600 });
 const timer = setInterval(() => { const now = new Date(); utimes(lock, now, now).catch(() => {}); }, beatMs);
 timer.unref();
 try { return await body(); }
 finally { clearInterval(timer); await rm(lock, { recursive: true, force: true }); }
}

/** A time-limit failure that names the address, its host and the seconds spent; any other error unchanged. */
export function named(error, url, signal, started, limitSeconds) {
 if (signal?.reason?.name !== 'TimeoutError') return error;
 return Error(`The download of ${url} (from ${new URL(url).host}) did not finish within ${limitSeconds} s (${Math.round((Date.now() - started) / 1000)} s since this download began). Check this computer's connection to ${new URL(url).host}, then run the same command again.`);
}
