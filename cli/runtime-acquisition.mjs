import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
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
 const lock = join(cache, `.acquire-${name}`), owner = join(lock, 'owner.json'), mine = randomUUID();
 // Folders a steal or release moved aside and could not remove (a race, a crash) are swept once they are old.
 for (const entry of await readdir(cache).catch(() => [])) {
  if (!entry.startsWith(`.acquire-${name}.stale-`) && !entry.startsWith(`.acquire-${name}.done-`)) continue;
  const aside = join(cache, entry);
  if (Date.now() - ((await stat(aside).catch(() => null))?.mtimeMs ?? Date.now()) > staleMs) await rm(aside, { recursive: true, force: true }).catch(() => {});
 }
 let told = false;
 for (;;) {
  signal?.throwIfAborted();
  let made = false;
  try { await mkdir(lock, { mode: 0o700 }); made = true; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (made) {
   // A waiter that judged this lock stale an instant ago may move it aside before the record lands: then it is lost, try again.
   try { await writeFile(owner, JSON.stringify({ pid: process.pid, id: mine, started: new Date().toISOString() }) + '\n', { mode: 0o600 }); }
   catch (error) { if (error.code !== 'ENOENT') throw error; continue; }
   // A waiter's hand-back can land on this path just after the record: hold only if it still names this command.
   try { if (JSON.parse(await readFile(owner, 'utf8')).id === mine) break; } catch {}
   continue;
  }
  let holder, beat;
  try { holder = JSON.parse(await readFile(owner, 'utf8')); } catch {}
  try { beat = (await stat(lock)).mtimeMs; } catch { continue; }
  if ((holder && !alive(holder.pid)) || Date.now() - beat > staleMs) {
   // Steal by moving the stale lock aside (one waiter wins the rename), then remove the moved copy.
   const aside = `${lock}.stale-${randomUUID()}`;
   try { await rename(lock, aside); } catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; continue; }
   // If what moved is not the lock judged stale (a successor took the path meanwhile), hand it back.
   let moved; try { moved = JSON.parse(await readFile(join(aside, 'owner.json'), 'utf8')); } catch {}
   if (moved?.id !== holder?.id) { await rename(aside, lock).catch(() => {}); continue; }
   await rm(aside, { recursive: true, force: true }).catch(() => {});
   continue;
  }
  if (!told) { told = true; waiting(holder); }
  await delay(pollMs, undefined, signal ? { signal } : undefined);
 }
 const timer = setInterval(() => { const now = new Date(); utimes(lock, now, now).catch(() => {}); }, beatMs);
 timer.unref();
 try { return await body(); }
 finally {
  clearInterval(timer);
  // Release only a lock this command still holds: one stolen while it was stopped belongs to its successor.
  try {
   if (JSON.parse(await readFile(owner, 'utf8')).id === mine) {
    const aside = `${lock}.done-${mine}`;
    await rename(lock, aside);
    await rm(aside, { recursive: true, force: true });
   }
  } catch {}
 }
}

/** A time-limit failure that names the address, its host, the seconds spent and what had arrived; any other error unchanged. */
export function named(error, url, signal, started, limitSeconds) {
 if (signal?.reason?.name !== 'TimeoutError') return error;
 const host = new URL(url).host, received = error?.received ? `, ${(error.received / 1024 / 1024).toFixed(1)} MB received` : '';
 return Error(`Too slow: the download of ${url} (from ${host}) was still running at rer's ${limitSeconds} s limit (${Math.round((Date.now() - started) / 1000)} s since it began${received}). Run the same command again on a faster connection.`);
}
