import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';

// sun_path holds 104 bytes on macOS and 108 on Linux, the terminating NUL included. Node 22 binds an overlong path
// truncated (`….sock` becomes `….so`), so the chmod after listen fails ENOENT; Node 26 refuses it EINVAL.
export const socketPathLimit = process.platform === 'darwin' ? 104 : 108;
const bytes = path => Buffer.byteLength(path);

// rer's own socket folder in a shared parent: made 0700, and used only when it is this user's real directory, so no
// one else can enter it or have made the name first (/tmp is shared). A socket left there by a killed process is
// removed by its record's owner (job-queue/index.mjs) or by the next process with that random name.
function privateFolder(parent) {
  const uid = process.getuid?.(), folder = join(parent, `rer-${uid ?? 'user'}`);
  try { mkdirSync(folder, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') return { problem: `${folder} could not be made (${error.code})` }; }
  const stat = lstatSync(folder);
  if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid)) return { problem: `${folder} is not this user's own folder` };
  if (stat.mode & 0o077) chmodSync(folder, 0o700);
  return { folder };
}

// Where a unix socket called `<name>.sock` lives: the preferred folder (already private, e.g. rer's jobs folder) when
// the path fits, else rer's private folder in the temp folder, else in /tmp. TMPDIR is long under macOS, Codex
// sandboxes and agents that point it at their workspace, so the temp folder is not enough on its own.
export function socketPath(name, preferred) {
  const file = `${name}.sock`, tried = [];
  if (preferred) {
    const path = join(preferred, file);
    if (bytes(path) < socketPathLimit) return path;
    tried.push(`${path} is ${bytes(path)} bytes`);
  }
  for (const parent of new Set([tmpdir(), '/tmp'])) {
    const path = join(parent, `rer-${process.getuid?.() ?? 'user'}`, file);
    if (bytes(path) >= socketPathLimit) { tried.push(`${path} is ${bytes(path)} bytes`); continue; }
    const { folder, problem } = privateFolder(parent);
    if (folder) return join(folder, file);
    tried.push(problem);
  }
  throw Error(`rer found no place for its ${file} socket: a socket path must be under ${socketPathLimit} bytes on this system, and ${tried.join('; ')}. Set TMPDIR to a short folder you own and run the command again.`);
}
