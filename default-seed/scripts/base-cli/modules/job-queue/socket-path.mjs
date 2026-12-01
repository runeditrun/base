import { tmpdir } from 'node:os';
import { join } from 'node:path';

// sun_path holds 104 bytes on macOS and 108 on Linux, the terminating NUL included.
export const socketPathLimit = process.platform === 'darwin' ? 104 : 108;
const fits = path => Buffer.byteLength(path) < socketPathLimit;

// Where a unix socket called `<name>.sock` can live: the first of the preferred folder, the temp folder and /tmp whose path
// fits the limit. TMPDIR is long under macOS and Codex sandboxes, so the temp folder is not enough on its own.
export function socketPath(name, preferred = tmpdir()) {
  for (const directory of [preferred, tmpdir(), '/tmp']) {
    const path = join(directory, `${name}.sock`);
    if (fits(path)) return path;
  }
  throw Error(`No folder gives a unix socket path under ${socketPathLimit} bytes for ${name}.sock`);
}
