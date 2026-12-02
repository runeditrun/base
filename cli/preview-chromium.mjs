import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { checkoutPlaywright } from './browser-runtime.mjs';

const run = promisify(execFile);
const present = path => access(path, constants.X_OK).then(() => true, () => false);
const complete = path => stat(join(path, 'INSTALLATION_COMPLETE')).then(info => info.isFile(), () => false);

const owned = info => info.uid === 0 || info.uid === process.getuid?.();

async function unmappedUid() {
 if (process.platform !== 'linux') return;
 const [mapping, overflow] = await Promise.all([
  readFile('/proc/self/uid_map', 'utf8'), readFile('/proc/sys/kernel/overflowuid', 'utf8'),
 ]).catch(() => []);
 if (mapping && !/^\s*0\s+0\s+4294967295\s*$/.test(mapping) && /^\d+$/.test(overflow.trim())) return Number(overflow);
}

// Check the path leading to the revision. A sticky ancestor protects the
// owned entry below it. Keep checking permissions above the account home
// even when the host's system directories are unmapped in a user namespace.
async function trustedParent(directory, userHome) {
 const home = resolve(userHome);
 let aboveHome = false, overflow;
 for (let path = directory; ; path = dirname(path)) {
  const info = await lstat(path);
  if (!info.isDirectory() || ((info.mode & 0o022) && !(info.mode & 0o1000))) return false;
  if (!owned(info)) {
   if (!aboveHome) return false;
   overflow ??= await unmappedUid();
   if (info.uid !== overflow || info.mode & 0o022) return false;
  }
  if (path === dirname(path)) return true;
  if (path === home) aboveHome = true;
 }
}

// Chromium loads shared libraries and resources beside the executable.
// Check the whole revision before probing or copying any of it. Framework
// symlinks on macOS must stay within the tree after relocation.
async function trustedRevision(root, path = root) {
 const info = await lstat(path);
 if (!owned(info)) return false;
 if (info.isSymbolicLink()) {
  const target = await readlink(path);
  return path !== root && !isAbsolute(target) && resolve(dirname(path), target).startsWith(root + '/') &&
   (await realpath(path)).startsWith(root + '/');
 }
 if (info.mode & 0o022) return false;
 if (!info.isDirectory()) return info.isFile();
 for (const name of await readdir(path)) {
  if (!await trustedRevision(root, join(path, name))) return false;
 }
 return true;
}

// Keep Playwright's private registry for downloads and launches. Import only
// its exact, platform-selected revision; a headed Chrome is not a headless shell.
export async function reusePreviewChromium(root) {
 const env = process.env, cache = env.PLAYWRIGHT_BROWSERS_PATH;
 if (!env.RER_HOME || cache !== join(env.RER_HOME, 'playwright')) return;
 const registry = checkoutPlaywright(root, { required: false })?.registry;
 const browser = registry?.findExecutable('chromium-headless-shell') ?? registry?.findExecutable('chromium');
 const executable = browser?.executablePath(), version = browser?.browserVersion;
 if (!executable || !version || dirname(browser.directory) !== cache || await present(executable)) return;
 const user = env.HOME || homedir();
 const roots = new Set([env.XDG_CACHE_HOME, process.platform === 'darwin' ? join(user, 'Library', 'Caches') : join(user, '.cache')].filter(Boolean));
 const binaryPath = relative(browser.directory, executable);
 for (const parent of roots) {
  const source = resolve(parent, 'ms-playwright', basename(browser.directory));
  // A directory left by an interrupted install or a different browser placed
  // under the expected revision is not a usable copy.
  if (!await present(join(source, binaryPath)) || !await complete(source)) continue;
  try {
   if (!await trustedParent(dirname(source), user) || !await trustedRevision(source)) continue;
  } catch (error) {
   if (['ENOENT', 'ELOOP', 'ENOTDIR', 'EACCES'].includes(error.code)) continue;
   throw error;
  }
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(cache, '.reuse-'));
  try {
   const copy = join(stage, 'browser'), binary = join(copy, binaryPath);
   try { await cp(source, copy, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE }); }
   catch (error) {
    if (error.code === 'ENOENT') continue; // Playwright can collect the shared revision during a copy.
    throw error;
   }
   if (!await complete(copy) || !await trustedRevision(copy)) continue;
   // Verify the bytes about to be published. The shared cache can change
   // while the private stage is being prepared.
   let stdout;
   try { ({ stdout } = await run(binary, ['--version'], { timeout: 5000, maxBuffer: 4096, env: { PATH: env.PATH, LANG: 'C' } })); }
   catch { continue; }
   if (stdout.trim().split(/\s+/).at(-1) !== version || !await present(binary)) continue;
   try { await rename(copy, browser.directory); }
   catch (error) {
    // A competing installer (or an existing partial directory) owns this
    // destination. Playwright's regular prerequisite check decides its state.
    if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
   }
  } finally { await rm(stage, { recursive: true, force: true }); }
  return;
 }
}
