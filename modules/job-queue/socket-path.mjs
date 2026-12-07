import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { accessSync, chmodSync, constants, lstatSync, mkdirSync, realpathSync } from 'node:fs';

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
  try {
    const stat = lstatSync(folder);
    if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid)) return { problem: `${folder} is not this user's own folder` };
    if (stat.mode & 0o077) chmodSync(folder, 0o700);
    return { folder };
  } catch (error) { return { problem: `${folder} could not be used (${error.code})` }; }
}

// The sealed starter grants this owner-only directory for Unix socket binds and connects. TMPDIR can be much longer.
function sealedSocketPath(file) {
  const supplied = process.env.CLAUDE_CODE_TMPDIR;
  const refuse = problem => Error(`rer could not open a Unix socket under the company seal. ${problem}`);
  if (!supplied || !isAbsolute(supplied)) throw refuse('The starter must supply an absolute socket directory in CLAUDE_CODE_TMPDIR.');
  let folder, stat;
  try {
    folder = realpathSync(supplied);
    stat = lstatSync(folder);
    accessSync(folder, constants.W_OK | constants.X_OK);
  } catch (error) { throw refuse(`The socket directory is unavailable (${error.code}): ${supplied}`); }
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077))
    throw refuse(`The socket directory must be private and owned by this user: ${folder}`);
  const path = join(folder, file);
  if (bytes(path) >= socketPathLimit)
    throw refuse(`The path is ${bytes(path)} bytes and must be under ${socketPathLimit} bytes. Socket directory: ${folder}`);
  return path;
}

// Where a unix socket called `<name>.sock` lives: the preferred folder (already private, e.g. rer's jobs folder) when
// the path fits, else rer's private folder in the temp folder, else in /tmp. TMPDIR is long under macOS, Codex
// sandboxes and agents that point it at their workspace, so the temp folder is not enough on its own.
export function socketPath(name, preferred) {
  const file = `${name}.sock`;
  if (process.env.STARTER_SEALED === '1') return sealedSocketPath(file);
  const tried = [];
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
