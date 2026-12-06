// Whether a process runs something in a checkout: its command line names an
// existing path inside it (a relative word resolves from the process's working
// directory). A browser, shell or editor that was only started there does not.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { promisify } from 'node:util';

async function words(pid) {
 if (process.platform === 'linux') return (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0').filter(Boolean);
 const { stdout } = await promisify(execFile)('/bin/ps', ['-o', 'command=', '-p', String(pid)], { timeout: 2000 });
 return stdout.trim().split(/\s+/).filter(Boolean);
}

// `root` and `cwd` are real paths. An unreadable command line counts as naming
// the checkout, which keeps the refusal it had before this check existed.
export async function namesCheckout(pid, root, cwd = root) {
 let argv;
 try { argv = await words(pid); } catch { return true; }
 return argv.some(word => {
  const value = word.startsWith('-') ? (word.includes('=') ? word.slice(word.indexOf('=') + 1) : '') : word;
  if (!value) return false;
  const path = isAbsolute(value) ? value : resolve(cwd, value);
  return (path === root || path.startsWith(root + '/')) && existsSync(path);
 });
}
