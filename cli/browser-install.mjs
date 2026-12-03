// rer browser-install: provision the checkout's pinned Playwright Chromium and
// chromium-headless-shell builds into PLAYWRIGHT_BROWSERS_PATH (or Playwright's
// default shared cache) with PLAYWRIGHT_SKIP_BROWSER_GC=1 so other seeds'
// builds in the same path survive.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { RerError } from './errors.mjs';
import { exactVersion, pnpmLockBlock } from './package-mode.mjs';
import { shared } from './shared.mjs';

const PLAYWRIGHT_PACKAGES = ['playwright-core', 'playwright', '@playwright/test'];
const TARGETS = ['chromium', 'chromium-headless-shell'];
const INDEX_FILE = '.rer-playwright-versions.json';
const EXEC_MODE = process.platform === 'win32' ? constants.F_OK : constants.X_OK;
const SAFE_PLAYWRIGHT_ENV = /^PLAYWRIGHT_(?:DOWNLOAD_HOST|DOWNLOAD_CONNECTION_TIMEOUT|CHROMIUM_DOWNLOAD_HOST|HOST_PLATFORM_OVERRIDE)$/;

const unquote = value => value.trim().replace(/^(['"])(.*)\1$/, '$2');
const stripPeerSuffix = value => unquote(value).replace(/\(.*$/, '').replace(/_.*$/, '');

function readPnpmLockVersion(text) {
 const lines = text.split(/\r?\n/);
 const indent = line => line.length - line.trimStart().length;
 const block = (from, to, key, depth) => pnpmLockBlock(lines, from, to, key, depth);
 const extractFromGroup = (from, to, entryDepth) => {
  for (let i = from; i < to; i++) {
   const line = lines[i];
   if (!line.trim() || indent(line) !== entryDepth) continue;
   const colon = line.indexOf(':');
   if (colon < 0) continue;
   const name = unquote(line.slice(0, colon));
   if (!PLAYWRIGHT_PACKAGES.includes(name)) continue;
   const inline = line.slice(colon + 1).trim();
   if (inline) {
    const clean = stripPeerSuffix(inline);
    if (exactVersion.test(clean)) return { version: clean, package: name };
   }
   let end = i + 1;
   while (end < to && (!lines[end].trim() || indent(lines[end]) > entryDepth)) end++;
   for (let j = i + 1; j < end; j++) {
    const match = /^\s+version:\s*(.+?)\s*$/.exec(lines[j]);
    if (!match) continue;
    const clean = stripPeerSuffix(match[1]);
    if (exactVersion.test(clean)) return { version: clean, package: name };
   }
  }
  return undefined;
 };
 const importers = block(0, lines.length, 'importers:', 0);
 const own = importers && block(...importers, '.:', 2);
 if (own) {
  for (const group of ['devDependencies', 'dependencies', 'optionalDependencies']) {
   const entries = block(...own, `${group}:`, 4);
   const found = entries && extractFromGroup(...entries, 6);
   if (found) return found;
  }
 }
 // pnpm v6 single-package lockfiles keep dependency groups at top level.
 for (const group of ['devDependencies', 'dependencies', 'optionalDependencies']) {
  const entries = block(0, lines.length, `${group}:`, 0);
  const found = entries && extractFromGroup(...entries, 2);
  if (found) return found;
 }
 // Fallback: resolved packages section (transitive or workspace importer).
 const packages = block(0, lines.length, 'packages:', 0);
 if (packages) {
  const [from, to] = packages;
  const matches = new Map();
  for (let i = from; i < to; i++) {
   const line = lines[i];
   if (!line.trim() || indent(line) !== 2) continue;
   const key = unquote(line.trim().replace(/:$/, '')).replace(/^\//, '');
   const v9 = /^(@playwright\/test|playwright-core|playwright)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\(|$)/.exec(key);
   const v6 = !v9 && /^(@playwright\/test|playwright-core|playwright)\/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:_|$)/.exec(key);
   const hit = v9 || v6;
   if (hit && exactVersion.test(hit[2]) && !matches.has(hit[1])) matches.set(hit[1], hit[2]);
  }
  for (const name of PLAYWRIGHT_PACKAGES) {
   if (matches.has(name)) return { version: matches.get(name), package: name };
  }
 }
 return undefined;
}

function readPackageLockVersion(lock) {
 if (!lock || typeof lock !== 'object') return undefined;
 if (lock.packages && typeof lock.packages === 'object') {
  for (const name of PLAYWRIGHT_PACKAGES) {
   const version = lock.packages[`node_modules/${name}`]?.version;
   if (typeof version === 'string' && exactVersion.test(version)) return { version, package: name };
  }
  // Workspace or nested node_modules entry (prefer shallowest path).
  const nested = [];
  for (const [key, entry] of Object.entries(lock.packages)) {
   const match = /(?:^|\/)node_modules\/(@playwright\/test|playwright-core|playwright)$/.exec(key);
   if (match && typeof entry?.version === 'string' && exactVersion.test(entry.version)) {
    nested.push({ key, package: match[1], version: entry.version });
   }
  }
  nested.sort((a, b) => a.key.length - b.key.length || PLAYWRIGHT_PACKAGES.indexOf(a.package) - PLAYWRIGHT_PACKAGES.indexOf(b.package));
  if (nested.length) return { version: nested[0].version, package: nested[0].package };
 }
 if (lock.dependencies && typeof lock.dependencies === 'object') {
  for (const name of PLAYWRIGHT_PACKAGES) {
   const version = lock.dependencies[name]?.version;
   if (typeof version === 'string' && exactVersion.test(version)) return { version, package: name };
  }
 }
 return undefined;
}

function readPackageJsonVersion(pkg) {
 if (!pkg || typeof pkg !== 'object') return { found: undefined, unpinned: undefined };
 let unpinned;
 for (const group of ['devDependencies', 'dependencies', 'optionalDependencies']) {
  const deps = pkg[group];
  if (!deps || typeof deps !== 'object') continue;
  for (const name of PLAYWRIGHT_PACKAGES) {
   const raw = deps[name];
   if (typeof raw !== 'string' || !raw.trim()) continue;
   const clean = raw.trim().replace(/^=/, '');
   if (exactVersion.test(clean)) return { found: { version: clean, package: name }, unpinned: undefined };
   unpinned ??= { package: name, specifier: raw.trim() };
  }
 }
 return { found: undefined, unpinned };
}

async function readTextOptional(file) {
 try { return await readFile(file, 'utf8'); }
 catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined; throw error; }
}

/** Read the exact Playwright version pinned in the checkout's lockfiles or package.json. */
export async function readPlaywrightPin(root) {
 const checked = [];
 let pkg, pkgText;
 const pkgPath = join(root, 'package.json');
 pkgText = await readTextOptional(pkgPath);
 if (pkgText !== undefined) {
  try { pkg = JSON.parse(pkgText); }
  catch (error) { throw new RerError('invalid_manifest', `Could not parse ${pkgPath}: ${error.message}`, 3); }
 }
 const preferPnpm = typeof pkg?.packageManager === 'string' && pkg.packageManager.startsWith('pnpm@');
 const lockOrder = preferPnpm ? ['pnpm-lock.yaml', 'package-lock.json'] : ['package-lock.json', 'pnpm-lock.yaml'];
 for (const file of lockOrder) {
  const full = join(root, file);
  const text = await readTextOptional(full);
  checked.push({ file, present: text !== undefined });
  if (text === undefined) continue;
  if (file === 'pnpm-lock.yaml') {
   const found = readPnpmLockVersion(text);
   if (found) return { ...found, source: file };
  } else {
   let lock;
   try { lock = JSON.parse(text); }
   catch (error) { throw new RerError('invalid_manifest', `Could not parse ${full}: ${error.message}`, 3); }
   const found = readPackageLockVersion(lock);
   if (found) return { ...found, source: file };
  }
 }
 checked.push({ file: 'package.json', present: pkg !== undefined });
 const { found, unpinned } = readPackageJsonVersion(pkg);
 if (found) return { ...found, source: 'package.json' };
 const presentFiles = checked.filter(entry => entry.present).map(entry => entry.file);
 const missingFiles = checked.filter(entry => !entry.present).map(entry => entry.file);
 const detail = [
  `Checked ${checked.map(entry => entry.file).join(', ')} in ${root} for ${PLAYWRIGHT_PACKAGES.join(', ')}`,
  presentFiles.length ? `(present: ${presentFiles.join(', ')}; absent: ${missingFiles.length ? missingFiles.join(', ') : 'none'})` : '(none of those files exist there)',
 ].join(' ');
 const rangeNote = unpinned
  ? ` Found ${unpinned.package} "${unpinned.specifier}" in package.json, which is not an exact X.Y.Z pin; lock it in pnpm-lock.yaml or package-lock.json, or pin an exact version in package.json.`
  : '';
 throw new RerError('playwright_pin_missing', `No pinned Playwright version found. ${detail}.${rangeNote}`, 3);
}

/** Resolve the browser cache directory Playwright will use, honouring PLAYWRIGHT_BROWSERS_PATH. */
export function resolveBrowsersPath(env = process.env, callerCwd = process.cwd()) {
 const explicit = env.PLAYWRIGHT_BROWSERS_PATH;
 if (explicit !== undefined && explicit.trim()) {
  if (explicit.trim() === '0') return '0';
  return resolve(callerCwd, explicit.trim());
 }
 const home = env.HOME || homedir();
 if (process.platform === 'darwin') return join(home, 'Library', 'Caches', 'ms-playwright');
 if (process.platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'ms-playwright');
 return join(env.XDG_CACHE_HOME || join(home, '.cache'), 'ms-playwright');
}

async function isCompleteDir(directory) {
 if (!directory) return false;
 try { return (await stat(join(directory, 'INSTALLATION_COMPLETE'))).isFile(); }
 catch { return false; }
}

async function isExecutable(file) {
 if (!file) return false;
 try { await access(file, EXEC_MODE); return true; }
 catch { return false; }
}

async function isBrowserReady(directory, executablePath) {
 if (!await isCompleteDir(directory)) return false;
 if (executablePath) return await isExecutable(executablePath);
 return true;
}

function matchingLocalPlaywright(root, version) {
 const pkgPath = join(root, 'package.json');
 if (!existsSync(pkgPath)) return undefined;
 const req = createRequire(pkgPath);
 for (const name of PLAYWRIGHT_PACKAGES) {
  if (!existsSync(join(root, 'node_modules', name, 'package.json'))) continue;
  let entry;
  try { entry = req.resolve(name); }
  catch (error) { if (error.code === 'MODULE_NOT_FOUND') continue; throw error; }
  let scope = createRequire(entry);
  if (name === '@playwright/test') {
   try { scope = createRequire(scope.resolve('playwright')); } catch { continue; }
  }
  let corePkg;
  try { corePkg = scope.resolve('playwright-core/package.json'); } catch { continue; }
  const core = dirname(corePkg);
  const manifest = scope(corePkg);
  if (manifest.version !== version) continue;
  try {
   const { registry } = manifest.exports?.['./lib/coreBundle']
    ? scope('playwright-core/lib/coreBundle').registry
    : scope(join(core, 'lib/server/registry/index.js'));
   return { cli: join(core, 'cli.js'), registry };
  } catch {
   return undefined;
  }
 }
 return undefined;
}

/** Parse `playwright install --dry-run` output into { chromium?: dir, 'chromium-headless-shell'?: dir }. */
export function parseDryRunLocations(text) {
 const locations = {};
 let current;
 const fallback = {};
 for (const line of text.split(/\r?\n/)) {
  const header = /\(playwright\s+(chromium(?:-headless-shell)?)\s+v[^)]+\)/i.exec(line);
  if (header) { current = header[1].toLowerCase(); continue; }
  const loc = /^\s*Install location:\s+(.+?)\s*$/i.exec(line);
  if (loc) {
   const dir = loc[1];
   if (current) { locations[current] = dir; current = undefined; }
   const base = basename(dir);
   if (/^chromium-\d+$/.test(base)) fallback.chromium ??= dir;
   if (/^chromium_headless_shell-\d+$/.test(base)) fallback['chromium-headless-shell'] ??= dir;
   continue;
  }
  if (!line.trim()) current = undefined;
 }
 for (const target of TARGETS) locations[target] ??= fallback[target];
 return locations;
}

async function listCompletedChromiumDirs(browsersPath) {
 const found = { chromium: new Set(), 'chromium-headless-shell': new Set() };
 if (browsersPath === '0') return found;
 let entries;
 try { entries = await readdir(browsersPath, { withFileTypes: true }); }
 catch { return found; }
 for (const entry of entries) {
  if (!entry.isDirectory()) continue;
  if (/^chromium-\d+$/.test(entry.name) && await isCompleteDir(join(browsersPath, entry.name))) found.chromium.add(entry.name);
  if (/^chromium_headless_shell-\d+$/.test(entry.name) && await isCompleteDir(join(browsersPath, entry.name))) found['chromium-headless-shell'].add(entry.name);
 }
 return found;
}

function safeSegment(name) {
 return typeof name === 'string' && Boolean(name) && !name.includes('/') && !name.includes('\\') && name !== '.' && name !== '..';
}

function safeRelativeWithin(dir, rel) {
 if (typeof rel !== 'string' || !rel || isAbsolute(rel)) return undefined;
 const resolved = resolve(dir, rel);
 return resolved.startsWith(resolve(dir) + sep) ? resolved : undefined;
}

async function readVersionIndex(browsersPath) {
 if (browsersPath === '0') return undefined;
 try {
  const data = JSON.parse(await readFile(join(browsersPath, INDEX_FILE), 'utf8'));
  return data && typeof data === 'object' && data.versions && typeof data.versions === 'object' ? data : undefined;
 } catch { return undefined; }
}

async function writeVersionIndex(browsersPath, version, targets) {
 if (browsersPath === '0' || !Object.keys(targets).length) return;
 try {
  await mkdir(browsersPath, { recursive: true });
  const existing = (await readVersionIndex(browsersPath)) ?? { version: 1, versions: {} };
  const next = {
   version: 1,
   versions: {
    ...existing.versions,
    [version]: { ...(existing.versions[version] ?? {}), ...targets },
   },
  };
  const temp = join(browsersPath, `.rer-playwright-versions.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  await writeFile(temp, JSON.stringify(next, null, 2) + '\n');
  try { await rename(temp, join(browsersPath, INDEX_FILE)); }
  catch { await rm(temp, { force: true }); }
 } catch { /* Best-effort cache index; installation itself already succeeded. */ }
}

async function buildInstallerEnv(browsersPath) {
 const { dependencyEnvironment } = await shared('dependency-environment.mjs');
 const env = dependencyEnvironment();
 for (const [key, value] of Object.entries(process.env)) {
  if (value !== undefined && SAFE_PLAYWRIGHT_ENV.test(key)) env[key] = value;
 }
 env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
 env.PLAYWRIGHT_SKIP_BROWSER_GC = '1';
 // Keep private Node's bin directory available as fallback for npx without
 // overriding a caller-supplied PATH.
 const nodeDir = dirname(process.execPath);
 const pathEntries = (env.PATH ?? '').split(delimiter).filter(Boolean);
 if (!pathEntries.includes(nodeDir)) env.PATH = [...pathEntries, nodeDir].join(delimiter);
 return env;
}

function npxExecutable() {
 return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

async function runInstaller(command, args, { cwd, env, streamProgress, captureStdout = false, display }) {
 let termination;
 const outputLines = [];
 let stdoutText = '';
 let child;
 const onSignal = signal => {
  termination ??= signal;
  if (child && child.exitCode === null && child.signalCode === null) {
   try { child.kill(signal); } catch {}
  }
 };
 process.on('SIGINT', onSignal);
 process.on('SIGTERM', onSignal);
 try {
  const result = await new Promise((done, reject) => {
   child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
   const record = (chunk, isStdout) => {
    const text = chunk.toString('utf8');
    if (isStdout && captureStdout) stdoutText += text;
    if (streamProgress) streamProgress(text);
    for (const line of text.split(/\r?\n/)) {
     if (line.trim()) {
      outputLines.push(line);
      if (outputLines.length > 40) outputLines.shift();
     }
    }
   };
   child.stdout.on('data', chunk => record(chunk, true));
   child.stderr.on('data', chunk => record(chunk, false));
   child.once('error', reject);
   child.once('close', (code, signal) => done({ code, signal }));
  });
  if (termination) {
   throw new RerError('cancelled', `Stopped by ${termination} after stopping ${display}.`, termination === 'SIGINT' ? 130 : 143);
  }
  return { ...result, stdout: stdoutText, tail: outputLines.slice(-12) };
 } catch (error) {
  if (error instanceof RerError) throw error;
  throw new RerError('browser_install_failed', `Could not run ${display}: ${error.message}`, 1);
 } finally {
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);
 }
}

async function formatFailure(display, result) {
 const { createRedaction } = await shared('redaction.mjs');
 const { redact } = createRedaction();
 const detail = result.tail.length ? `\n${redact(result.tail.join('\n'))}` : '';
 const status = result.signal ? `signal ${result.signal}` : `exit ${result.code}`;
 return new RerError('browser_install_failed', `Playwright browser install failed (${status}): ${display}${detail}`, 1);
}

/** Provision chromium and chromium-headless-shell for the checkout's pinned Playwright version. */
export async function browserInstall(root, { json = false, progress } = {}) {
 const pin = await readPlaywrightPin(root);
 const version = pin.version;
 let browsersPath = resolveBrowsersPath(process.env, process.cwd());
 const env = await buildInstallerEnv(browsersPath);
 const stream = json ? undefined : progress;

 // Path 1: checkout's own node_modules holds the exact pinned playwright-core.
 const prevBrowsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
 if (browsersPath !== '0') process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
 let local;
 try { local = matchingLocalPlaywright(root, version); }
 finally {
  if (prevBrowsersPath === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  else process.env.PLAYWRIGHT_BROWSERS_PATH = prevBrowsersPath;
 }
 if (local) {
  const resolvedTargets = [];
  for (const name of TARGETS) {
   const exec = local.registry.findExecutable(name);
   if (!exec) continue;
   const directory = exec.directory;
   const executablePath = exec.executablePath();
   resolvedTargets.push({ name, directory, executablePath });
  }
  if (!resolvedTargets.length) {
   throw new RerError('browser_install_failed', `Playwright ${version} registry lists neither chromium nor chromium-headless-shell.`, 1);
  }
  if (browsersPath === '0' && resolvedTargets[0]?.directory) {
   browsersPath = dirname(resolvedTargets[0].directory);
  }
  const installed = [], skipped = [], missing = [];
  for (const target of resolvedTargets) {
   if (await isBrowserReady(target.directory, target.executablePath)) skipped.push(target.name);
   else missing.push(target);
  }
  if (missing.length) {
   const names = missing.map(target => target.name);
   const display = `node ${relative(root, local.cli)} install ${names.join(' ')}`;
   stream?.(`Installing Playwright ${version} (${names.join(', ')}) into ${browsersPath}...\n`);
   const run = await runInstaller(process.execPath, [local.cli, 'install', ...names], { cwd: root, env, streamProgress: stream, display });
   if (run.code !== 0) throw await formatFailure(display, run);
   const stillMissing = [];
   for (const target of missing) {
    if (await isBrowserReady(target.directory, target.executablePath)) installed.push(target.name);
    else stillMissing.push(target.name);
   }
   if (stillMissing.length) {
    throw new RerError('browser_install_incomplete', `Playwright ${version} finished without installing ${stillMissing.join(', ')} in ${browsersPath}.`, 3);
   }
  }
  const indexEntries = {};
  for (const target of resolvedTargets) {
   if (dirname(target.directory) === browsersPath) {
    indexEntries[target.name] = {
     dir: basename(target.directory),
     ...(target.executablePath ? { executable: relative(target.directory, target.executablePath) } : {}),
    };
   }
  }
  await writeVersionIndex(browsersPath, version, indexEntries);
  return { version, browsersPath, installed, skipped };
 }

 // Path 2: no matching node_modules/playwright-core; use fast index or npx playwright@<version>.
 const npx = npxExecutable();
 const index = await readVersionIndex(browsersPath);
 const indexed = index?.versions?.[version];
 if (indexed && typeof indexed === 'object') {
  const ready = [], missing = [], checkedTargets = [];
  for (const name of TARGETS) {
   const entry = indexed[name];
   if (!entry || !safeSegment(entry.dir)) continue;
   const dir = join(browsersPath, entry.dir);
   const execPath = entry.executable ? safeRelativeWithin(dir, entry.executable) : undefined;
   checkedTargets.push({ name, dir, execPath });
   if (await isBrowserReady(dir, execPath)) ready.push(name);
   else missing.push({ name, dir, execPath });
  }
  if (checkedTargets.length === TARGETS.length) {
   if (!missing.length) return { version, browsersPath, installed: [], skipped: ready };
   const names = missing.map(target => target.name);
   const display = `${npx} -y playwright@${version} install ${names.join(' ')}`;
   stream?.(`Installing Playwright ${version} (${names.join(', ')}) into ${browsersPath}...\n`);
   const run = await runInstaller(npx, ['-y', `playwright@${version}`, 'install', ...names], { cwd: root, env, streamProgress: stream, display });
   if (run.code !== 0) throw await formatFailure(display, run);
   const installed = [], stillMissing = [];
   for (const target of missing) {
    if (await isBrowserReady(target.dir, target.execPath)) installed.push(target.name);
    else stillMissing.push(target.name);
   }
   if (stillMissing.length) {
    throw new RerError('browser_install_incomplete', `Playwright ${version} finished without installing ${stillMissing.join(', ')} in ${browsersPath}.`, 3);
   }
   return { version, browsersPath, installed, skipped: ready };
  }
 }

 const before = await listCompletedChromiumDirs(browsersPath);
 const hasAnyExisting = before.chromium.size > 0 || before['chromium-headless-shell'].size > 0;
 if (hasAnyExisting && browsersPath !== '0') {
  // Probe exact install locations so an externally populated shared cache is a no-op too.
  const dryDisplay = `${npx} -y playwright@${version} install --dry-run ${TARGETS.join(' ')}`;
  const dry = await runInstaller(npx, ['-y', `playwright@${version}`, 'install', '--dry-run', ...TARGETS], { cwd: root, env, captureStdout: true, display: dryDisplay });
  if (dry.code === 0) {
   const locations = parseDryRunLocations(dry.stdout);
   const knownTargets = TARGETS.filter(name => locations[name]);
   if (knownTargets.length) {
    const skipped = [], missing = [];
    for (const name of knownTargets) {
     if (await isCompleteDir(locations[name])) skipped.push(name);
     else missing.push(name);
    }
    if (missing.length) {
     const display = `${npx} -y playwright@${version} install ${missing.join(' ')}`;
     stream?.(`Installing Playwright ${version} (${missing.join(', ')}) into ${browsersPath}...\n`);
     const run = await runInstaller(npx, ['-y', `playwright@${version}`, 'install', ...missing], { cwd: root, env, streamProgress: stream, display });
     if (run.code !== 0) throw await formatFailure(display, run);
     const stillMissing = [];
     for (const name of missing) {
      if (!await isCompleteDir(locations[name])) stillMissing.push(name);
     }
     if (stillMissing.length) {
      throw new RerError('browser_install_incomplete', `Playwright ${version} finished without installing ${stillMissing.join(', ')} in ${browsersPath}.`, 3);
     }
    }
    const indexEntries = {};
    for (const name of knownTargets) {
     if (dirname(resolve(locations[name])) === resolve(browsersPath)) {
      indexEntries[name] = { dir: basename(locations[name]) };
     }
    }
    await writeVersionIndex(browsersPath, version, indexEntries);
    return { version, browsersPath, installed: missing, skipped };
   }
  }
 }

 // Empty cache (or older Playwright without --dry-run): install both targets in one npx call.
 const display = `${npx} -y playwright@${version} install ${TARGETS.join(' ')}`;
 stream?.(`Installing Playwright ${version} (${TARGETS.join(', ')}) into ${browsersPath}...\n`);
 const run = await runInstaller(npx, ['-y', `playwright@${version}`, 'install', ...TARGETS], { cwd: root, env, streamProgress: stream, display });
 if (run.code !== 0) throw await formatFailure(display, run);
 const after = await listCompletedChromiumDirs(browsersPath);
 const installed = [], skipped = [], indexEntries = {};
 for (const name of TARGETS) {
  const added = [...after[name]].filter(dir => !before[name].has(dir));
  if (added.length) {
   installed.push(name);
   indexEntries[name] = { dir: added[0] };
  } else if (after[name].size > 0) {
   skipped.push(name);
   if (after[name].size === 1) indexEntries[name] = { dir: [...after[name]][0] };
  }
 }
 if (!installed.length && !skipped.length && browsersPath !== '0') {
  throw new RerError('browser_install_incomplete', `Playwright ${version} finished without installing Chromium browsers in ${browsersPath}.`, 3);
 }
 await writeVersionIndex(browsersPath, version, indexEntries);
 return { version, browsersPath, installed, skipped };
}

export async function browserInstallCommand(options, out) {
 const result = await browserInstall(options.cwd, {
  json: options.json,
  progress: text => out.progress(text),
 });
 if (options.json) {
  out.human(JSON.stringify(result));
 } else if (!result.installed.length) {
  out.human(`Playwright ${result.version} browsers already installed in ${result.browsersPath}: ${result.skipped.join(', ')}.`);
 } else if (!result.skipped.length) {
  out.human(`Installed Playwright ${result.version} browsers (${result.installed.join(', ')}) in ${result.browsersPath}.`);
 } else {
  out.human(`Installed Playwright ${result.version} browsers (${result.installed.join(', ')}) in ${result.browsersPath}; already installed: ${result.skipped.join(', ')}.`);
 }
 return 0;
}
