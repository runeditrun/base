import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// macOS sun_path holds 104 bytes including the terminating NUL.
export const socketPathLimit = 104;

function privateDirectory(path, uid) {
  try { mkdirSync(path, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== uid) throw Error(`rer socket directory is not owned by the current user: ${path}`);
  if ((stat.mode & 0o7777) !== 0o700) chmodSync(path, 0o700);
}

// The absolute /tmp spelling keeps the bind path short even on macOS. Scope
// by the real checkout path so callers and their children agree independently
// of their working directory, symlink aliases and temporary-directory settings.
export function socketPath(name, checkout = process.cwd()) {
  const uid = process.getuid();
  const scope = createHash('sha256').update(realpathSync(checkout)).digest('hex').slice(0, 24);
  const user = join('/tmp', `rer-${uid}`);
  const directory = join(user, scope);
  const path = join(directory, `${name}.sock`);
  if (!/^[a-z0-9-]+$/.test(name) || Buffer.byteLength(path) >= socketPathLimit)
    throw Error(`Invalid rer socket name or path exceeds the Unix socket limit: ${name}`);
  privateDirectory(user, uid);
  privateDirectory(directory, uid);
  return path;
}
