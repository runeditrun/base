import { DatabaseSync } from 'node:sqlite';
import { chmod, lstat, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

// SQLite keeps deleted rows readable in the file until their pages are reused.
// An import deletes its staged copy of the archive when it ends, so the local
// database is rewritten without them. VACUUM INTO keeps every rowid, which the
// tables without a primary key are identified by; the rename is atomic, so an
// interrupted rewrite leaves the database as it was. The caller holds the
// checkout's operation lock and has closed the storage runtime.
export async function compactLocalDatabase(root) {
 const directory = join(root, '.wrangler/state/v3/d1/miniflare-D1DatabaseObject');
 const names = await readdir(directory).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
 for (const name of names.filter(name => /^[a-f0-9]{64}\.sqlite$/.test(name))) {
  const path = join(directory, name), next = path + '.compact', info = await lstat(path);
  if (!info.isFile()) continue;
  await rm(next, { force: true });
  const db = new DatabaseSync(path);
  try {
   if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rer_portability_jobs'").get()) continue;
   const checkpoint = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
   if (checkpoint?.busy) throw Object.assign(Error('The local database is open in another process.'), { code: 'SQLITE_BUSY' });
   db.prepare('VACUUM INTO ?').run(next);
  } catch (error) { await rm(next, { force: true }); throw error; }
  finally { db.close(); }
  await chmod(next, info.mode & 0o777);
  await rename(next, path);
  for (const suffix of ['-wal', '-shm']) await rm(path + suffix, { force: true });
 }
}
