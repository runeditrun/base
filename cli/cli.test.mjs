import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rename, rm, cp, symlink, readdir, realpath, chmod, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exportCLI, inventory } from './export.mjs';
import { parse } from './parse.mjs';
import { releasePaths } from './release.mjs';
import { doorRelease } from './door-release.mjs';
import { authoringVerbs, browserInstallVerb, verbs, commonFlags } from './contract.mjs';
import { readPlaywrightPin, parseDryRunLocations } from './browser-install.mjs';
import { isolatedQueue } from './fixtures/queue.mjs';
import { checkExportedReviewPages } from './fixtures/review-pages.mjs';
import { checkNativeOpen } from './fixtures/native-open.mjs';
import { downloadPnpm } from './pnpm-runtime.mjs';
import { applyRerHome } from './rer-home.mjs';
import { createCommands } from '../onboarding/commands.mjs';
import { checkOwnerLoopback } from './fixtures/owner-loopback.mjs';
import { ownerEntryReady } from './owner-entry-ready.mjs';
import { pidExists } from '../modules/job-queue/processes.mjs';
import { rewriteTestLaunches } from '../scripts/export-cli/test-launches.mjs';
import { gitReader } from '../edition-authoring/files.mjs';
const base = resolve(import.meta.dirname, '..'), cli = join(base, 'bin/rer.mjs');
const environment = () => ({ PATH: process.env.PATH, HOME: process.env.HOME, TZ: 'UTC' });
const run = (root, args, entry = cli, env = environment(), timeout = 20000) => spawnSync(process.execPath, [entry, ...args], { cwd: root, encoding: 'utf8', env, timeout });
async function project(t) {
 const root = await mkdtemp(join(tmpdir(), 'rer-independent-'));
 t.after(() => rm(root, { recursive: true, force: true }));
 const env = await isolatedQueue(t, environment());
 await writeFile(join(root, 'task.mjs'), "process.stdout.write(JSON.stringify(process.argv.slice(2))+'\\n');process.exit(Number(process.env.PROJECT_TEST_EXIT??0));\n");
 const descriptor = { version: 2, project: 'example/project', runtime: { requirements: [{ name: 'node', version: 'project-owned' }] }, requiredEnvironment: [], commands: { verify: { argv: ['node', 'task.mjs'], inputs: ['task.mjs'], effects: 'Runs the independent project check.' } } };
 await writeFile(join(root, 'OPERATIONS.json'), JSON.stringify(descriptor));
 return { root, env, descriptor, run: (args, entry) => run(root, args, entry, env), async save() { await writeFile(join(root, 'OPERATIONS.json'), JSON.stringify(descriptor)); } };
}
const events = result => result.stdout.trim().split('\n').map(line => JSON.parse(line));

test('outside a checkout every command help is effect-free, and rer clone takes a seed\'s catalogue release at its tag', async t => {
 const root = await mkdtemp(join(tmpdir(), 'rer-help-')); t.after(() => rm(root, { recursive: true, force: true }));
 for (const verb of [...Object.keys({...verbs, ...authoringVerbs}), 'browser-install', 'logs']) {
  const result = run(root, [verb, '--help']);
  assert.equal(result.status, 0, `${verb}: ${result.stderr}`); assert.match(result.stdout, /Usage:/);
  const json = run(root, [verb, '--help', '--json']); assert.equal(json.status, 0); assert.equal(events(json).at(-1).event, 'result');
 }
 const globalHelp = run(root, ['browser-install', '--help'], join(base, 'global/rer.mjs'));
 assert.equal(globalHelp.status, 0, globalHelp.stderr);
 assert.match(globalHelp.stdout, /PLAYWRIGHT_BROWSERS_PATH/);
 assert.match(globalHelp.stdout, /PLAYWRIGHT_SKIP_BROWSER_GC=1/);
 for (const argv of [['dev','--foreground','--help'], ['preview','--detach','--help']]) assert.equal(run(root,argv).status,0);
 assert.deepEqual(await readdir(root), []);
 await writeFile(join(root,'OPERATIONS.json'),'{invalid configuration');
 for(const verb of Object.keys({...verbs, ...authoringVerbs}))assert.equal(run(root,[verb,'--','--help','--json']).status,0,'package-forwarded help precedes configuration validation');
 assert.deepEqual(await readdir(root),['OPERATIONS.json']);
 const scope = join(root, 'node_modules', '@runeditrun');
 await mkdir(scope, { recursive: true });
 await symlink(dirname(fileURLToPath(import.meta.resolve('rer-legacy-fixture/package.json'))), join(scope, 'rer'), 'dir');
 const journey = join(root, 'journey.mjs');
 const journeySource = `import { spawnSync } from 'node:child_process';
 const result = spawnSync('pnpm', ['deploy', '--', '--env-file', 'absent.env', '--help'], { encoding: 'utf8' });
 process.stdout.write(result.stdout);
 process.stderr.write(result.stderr);
 process.exitCode = result.status;`;
 await writeFile(journey, rewriteTestLaunches(journeySource, 'journey.mjs', { deploy: 'node -- scripts/rer.mjs deploy' }).text);
 const converted = run(root, [], journey);
 assert.equal(converted.status, 0, converted.stderr);
 assert.match(converted.stdout, /Usage:.*deploy/);
 // rer clone, also outside a checkout: the catalogue's release at its tag, its commit checked, never under rer's private dot folders.
 const cloned = await mkdtemp(join(tmpdir(), 'rer-clone-')); t.after(() => rm(cloned, { recursive: true, force: true }));
 const source = join(cloned, 'source'), work = join(cloned, 'company'), git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'tag.gpgSign=false', '-c', 'commit.gpgsign=false', ...args], { cwd: source, encoding: 'utf8' });
 await mkdir(source); await mkdir(work);
 await writeFile(join(source, 'seed.json'), JSON.stringify({ id: 'shop', name: 'Shop' }));
 await writeFile(join(source, 'rer-setup.json'), JSON.stringify({ fields: [
  { name: 'APP_NAME', label: 'Application name', kind: 'text', required: true, default: 'Shop' },
  { name: 'SESSION_SECRET', label: 'Session secret', kind: 'secret', required: true, generate: 'hex' }] }));
 await mkdir(join(source, 'src'));
 await writeFile(join(source, 'src/first-run.json'), JSON.stringify({ takes: {
  website: {}, name: {}, note: { required: false }, open: { default: false },
 }, requiresAny: [['website', 'name']] }));
 git('init', '-q'); git('add', '.'); git('commit', '-qm', 'release'); assert.equal(git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0').status, 0);
 const commit = git('rev-parse', 'HEAD').stdout.trim();
 const offline = gitReader(source, true);
 try { assert.equal(offline.commitAt('refs/tags/v1.0.0'), commit); }
 finally { offline.close(); }
 const catalogue = async (revision, version = '1.0.0') => { await writeFile(join(cloned, 'seeds.json'), JSON.stringify({ seeds: [{ id: 'shop', name: 'Shop', version,
  releasePin: { repository: pathToFileURL(source).href, tag: `v${version}` }, releaseProvenance: { tag: `v${version}`, revision } }] })); };
 const clone = (...args) => spawnSync(process.execPath, [join(base, 'global/rer.mjs'), 'clone', ...args], { cwd: work, encoding: 'utf8', timeout: 30000,
  env: { ...environment(), RER_CATALOGUE_URL: pathToFileURL(join(cloned, 'seeds.json')).href } });
 await catalogue(commit);
 for (const private_ of ['.rer/shop', '.seed/shop', '.RER/nested/shop']) {
  const refused = clone('shop', private_);
  assert.equal(refused.status, 2, refused.stderr); assert.match(refused.stderr, /private folder \.(?:rer|seed)/i); assert.deepEqual(await readdir(work), []);
 }
 // An ordinary dot folder (a company's .orchestrator) holds a clone like any other folder, and its commit is still checked.
 const ordinary = clone('shop', '.orchestrator/companies/setup/shop');
 assert.equal(ordinary.status, 0, ordinary.stderr);
 assert.equal(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: join(work, '.orchestrator/companies/setup/shop'), encoding: 'utf8' }).stdout.trim(), commit);
 await rm(join(work, '.orchestrator'), { recursive: true, force: true });
 const done = clone('shop');
 assert.equal(done.status, 0, done.stderr);
 assert.equal(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: join(work, 'shop'), encoding: 'utf8' }).stdout.trim(), commit);
 assert.match(done.stdout, /APP_NAME/); assert.doesNotMatch(done.stdout, /SESSION_SECRET/);
 assert.match(done.stdout, /For production, give at least one of company\.website, company\.name/);
 assert.match(done.stdout, /company\.note .*optional/);
 assert.match(done.stdout, /company\.open .*the seed has a default/);
 await catalogue('0'.repeat(40));
 const wrong = clone('shop', 'other');
 assert.equal(wrong.status, 4, wrong.stderr); assert.deepEqual((await readdir(work)).sort(), ['shop']);
 await writeFile(join(source, 'src/first-run.json'), JSON.stringify({ takes: { website: {} }, requiresAny: [['website', 'typo']] }));
 git('add', '.'); assert.equal(git('commit', '-qm', 'invalid declaration [skip ci]').status, 0);
 assert.equal(git('tag', '-a', 'v1.0.1', '-m', 'v1.0.1').status, 0);
 await catalogue(git('rev-parse', 'HEAD').stdout.trim(), '1.0.1');
 const invalid = clone('shop', 'other');
 assert.equal(invalid.status, 2, invalid.stderr);
 assert.match(invalid.stderr, /requiresAny.*distinct keys declared in takes/);
 assert.deepEqual(await readdir(work), ['shop'], 'a refused clone leaves no new checkout');
 await mkdir(join(work, 'other'));
 assert.equal(clone('shop', 'other').status, 2);
 assert.deepEqual(await readdir(join(work, 'other')), [], 'an existing empty destination is restored');

 await checkDoorRelease(cloned);

 // rer browser-install: pin discovery, local playwright-core, npx fallback, shared path GC preservation, and fast no-op.
 const biRoot = await mkdtemp(join(tmpdir(), 'rer-browser-install-'));
 t.after(() => rm(biRoot, { recursive: true, force: true }));
 const emptySeed = join(biRoot, 'empty');
 await mkdir(emptySeed);
 const missingPin = run(emptySeed, ['browser-install']);
 assert.equal(missingPin.status, 3, missingPin.stdout + missingPin.stderr);
 for (const expected of ['package-lock.json', 'pnpm-lock.yaml', 'package.json', 'playwright-core', 'playwright', '@playwright/test']) {
  assert.ok(missingPin.stderr.includes(expected), `missing pin error should mention ${expected}: ${missingPin.stderr}`);
 }
 const rangeSeed = join(biRoot, 'range');
 await mkdir(rangeSeed);
 await writeFile(join(rangeSeed, 'package.json'), JSON.stringify({ devDependencies: { '@playwright/test': '^1.63.0' } }));
 await assert.rejects(() => readPlaywrightPin(rangeSeed), error => error.exitCode === 3 && error.message.includes('^1.63.0'));
 await writeFile(join(rangeSeed, 'package.json'), JSON.stringify({ devDependencies: { '@playwright/test': '1.63.0' } }));
 assert.deepEqual(await readPlaywrightPin(rangeSeed), { version: '1.63.0', package: '@playwright/test', source: 'package.json' });
 await writeFile(join(rangeSeed, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .:\n    devDependencies:\n      '@playwright/test':\n        specifier: 1.63.0\n        version: 1.63.0(@types/node@24.0.0)\n");
 assert.deepEqual(await readPlaywrightPin(rangeSeed), { version: '1.63.0', package: '@playwright/test', source: 'pnpm-lock.yaml' });
 const lockOnly = join(biRoot, 'lock-only');
 await mkdir(lockOnly);
 await writeFile(join(lockOnly, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/playwright': { version: '1.64.0' } } }));
 assert.deepEqual(await readPlaywrightPin(lockOnly), { version: '1.64.0', package: 'playwright', source: 'package-lock.json' });
 const v1Lock = join(biRoot, 'v1-lock');
 await mkdir(v1Lock);
 await writeFile(join(v1Lock, 'package-lock.json'), JSON.stringify({ lockfileVersion: 1, dependencies: { 'playwright-core': { version: '1.62.1' } } }));
 assert.deepEqual(await readPlaywrightPin(v1Lock), { version: '1.62.1', package: 'playwright-core', source: 'package-lock.json' });
 assert.deepEqual(
  parseDryRunLocations('Chrome for Testing 156 (playwright chromium v1248)\n  Install location: /tmp/pw/chromium-1248\n\nChrome Headless Shell 156 (playwright chromium-headless-shell v1248)\n  Install location: /tmp/pw/chromium_headless_shell-1248\n'),
  { chromium: '/tmp/pw/chromium-1248', 'chromium-headless-shell': '/tmp/pw/chromium_headless_shell-1248' },
 );

 // Path 1: matching local node_modules/playwright-core, shared PLAYWRIGHT_BROWSERS_PATH, PLAYWRIGHT_SKIP_BROWSER_GC=1.
 const localSeed = join(biRoot, 'local-seed'), sharedBrowsers = join(biRoot, 'shared-browsers'), cliLog = join(biRoot, 'local-cli.log');
 await mkdir(join(localSeed, 'node_modules/playwright-core/lib/server/registry'), { recursive: true });
 await mkdir(join(sharedBrowsers, 'chromium-9999'), { recursive: true });
 await writeFile(join(sharedBrowsers, 'chromium-9999/INSTALLATION_COMPLETE'), '');
 await writeFile(join(localSeed, 'package.json'), JSON.stringify({ packageManager: 'pnpm@10.12.4', devDependencies: { 'playwright-core': '1.63.0' } }));
 await writeFile(join(localSeed, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .:\n    devDependencies:\n      playwright-core:\n        specifier: 1.63.0\n        version: 1.63.0\n");
 await writeFile(join(localSeed, 'node_modules/playwright-core/package.json'), JSON.stringify({ name: 'playwright-core', version: '1.63.0', main: 'index.js' }));
 await writeFile(join(localSeed, 'node_modules/playwright-core/index.js'), 'module.exports = { chromium: {} };\n');
 await writeFile(join(localSeed, 'node_modules/playwright-core/lib/server/registry/index.js'), `
  const path = require('node:path');
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const dirs = { chromium: path.join(base, 'chromium-1243'), 'chromium-headless-shell': path.join(base, 'chromium_headless_shell-1243') };
  module.exports = { registry: { findExecutable(name) {
   const directory = dirs[name];
   if (!directory) return undefined;
   return { directory, executablePath: () => path.join(directory, name === 'chromium' ? 'chrome' : 'headless_shell') };
  } } };
 `);
 await writeFile(join(localSeed, 'node_modules/playwright-core/cli.js'), `
  const fs = require('node:fs');
  const path = require('node:path');
  fs.appendFileSync(${JSON.stringify(cliLog)}, JSON.stringify({ args: process.argv.slice(2), path: process.env.PLAYWRIGHT_BROWSERS_PATH, skipGc: process.env.PLAYWRIGHT_SKIP_BROWSER_GC }) + '\\n');
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH;
  for (const name of process.argv.slice(3)) {
   const dir = path.join(base, name === 'chromium' ? 'chromium-1243' : 'chromium_headless_shell-1243');
   fs.mkdirSync(dir, { recursive: true });
   const bin = path.join(dir, name === 'chromium' ? 'chrome' : 'headless_shell');
   fs.writeFileSync(bin, '#!/bin/sh\\nexit 0\\n');
   fs.chmodSync(bin, 0o755);
   fs.writeFileSync(path.join(dir, 'INSTALLATION_COMPLETE'), '');
  }
 `);
 const localEnv = { ...environment(), PLAYWRIGHT_BROWSERS_PATH: sharedBrowsers };
 const firstLocal = run(localSeed, ['browser-install', '--json'], cli, localEnv);
 assert.equal(firstLocal.status, 0, firstLocal.stdout + firstLocal.stderr);
 assert.deepEqual(JSON.parse(firstLocal.stdout.trim()), {
  version: '1.63.0', browsersPath: sharedBrowsers, installed: ['chromium', 'chromium-headless-shell'], skipped: [],
 });
 const firstCalls = (await readFile(cliLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
 assert.equal(firstCalls.length, 1);
 assert.deepEqual(firstCalls[0], { args: ['install', 'chromium', 'chromium-headless-shell'], path: sharedBrowsers, skipGc: '1' });
 assert.equal((await stat(join(sharedBrowsers, 'chromium-9999/INSTALLATION_COMPLETE'))).isFile(), true, 'sibling seed browser survives');
 // Second run: fast no-op, does not invoke cli.js.
 const secondLocal = run(localSeed, ['browser-install', '--json'], cli, localEnv);
 assert.equal(secondLocal.status, 0, secondLocal.stdout + secondLocal.stderr);
 assert.deepEqual(JSON.parse(secondLocal.stdout.trim()), {
  version: '1.63.0', browsersPath: sharedBrowsers, installed: [], skipped: ['chromium', 'chromium-headless-shell'],
 });
 const secondHuman = run(localSeed, ['browser-install'], cli, localEnv);
 assert.equal(secondHuman.status, 0, secondHuman.stderr);
 assert.match(secondHuman.stdout, /already installed/i);
 assert.equal((await readFile(cliLog, 'utf8')).trim().split('\n').length, 1, 'no-op run never invokes installer');
 // Partial: remove headless shell only -> installs only chromium-headless-shell.
 await rm(join(sharedBrowsers, 'chromium_headless_shell-1243'), { recursive: true, force: true });
 const partialLocal = run(localSeed, ['browser-install', '--json'], cli, localEnv);
 assert.equal(partialLocal.status, 0, partialLocal.stdout + partialLocal.stderr);
 assert.deepEqual(JSON.parse(partialLocal.stdout.trim()), {
  version: '1.63.0', browsersPath: sharedBrowsers, installed: ['chromium-headless-shell'], skipped: ['chromium'],
 });
 const afterPartialCalls = (await readFile(cliLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
 assert.deepEqual(afterPartialCalls.at(-1).args, ['install', 'chromium-headless-shell']);

 // Path 2: no node_modules, package-lock.json only, via global launcher + fake npx on PATH.
 const fakeBin = join(biRoot, 'fake-bin'), npxLog = join(biRoot, 'npx.log'), npxBrowsers = join(biRoot, 'npx-browsers');
 await mkdir(fakeBin);
 const fakeNpx = join(fakeBin, 'npx');
 await writeFile(fakeNpx, `#!${process.execPath}
  const fs = require('node:fs');
  const path = require('node:path');
  const args = process.argv.slice(2);
  fs.appendFileSync(${JSON.stringify(npxLog)}, JSON.stringify({ args, path: process.env.PLAYWRIGHT_BROWSERS_PATH, skipGc: process.env.PLAYWRIGHT_SKIP_BROWSER_GC }) + '\\n');
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (args.includes('--dry-run')) {
   console.log('Chrome for Testing 156 (playwright chromium v1248)');
   console.log('  Install location: ' + path.join(base, 'chromium-1248'));
   console.log('Chrome Headless Shell 156 (playwright chromium-headless-shell v1248)');
   console.log('  Install location: ' + path.join(base, 'chromium_headless_shell-1248'));
   process.exit(0);
  }
  for (const name of args.filter(a => a === 'chromium' || a === 'chromium-headless-shell')) {
   const dir = path.join(base, name === 'chromium' ? 'chromium-1248' : 'chromium_headless_shell-1248');
   fs.mkdirSync(dir, { recursive: true });
   fs.writeFileSync(path.join(dir, 'INSTALLATION_COMPLETE'), '');
  }
 `);
 await chmod(fakeNpx, 0o755);
 const npxEnv = { ...environment(), PATH: `${fakeBin}:${process.env.PATH}`, PLAYWRIGHT_BROWSERS_PATH: npxBrowsers };
 const firstNpx = run(lockOnly, ['browser-install', '--json'], join(base, 'global/rer.mjs'), npxEnv);
 assert.equal(firstNpx.status, 0, firstNpx.stdout + firstNpx.stderr);
 assert.deepEqual(JSON.parse(firstNpx.stdout.trim()), {
  version: '1.64.0', browsersPath: npxBrowsers, installed: ['chromium', 'chromium-headless-shell'], skipped: [],
 });
 const npxCalls1 = (await readFile(npxLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
 assert.equal(npxCalls1.length, 1);
 assert.deepEqual(npxCalls1[0], { args: ['-y', 'playwright@1.64.0', 'install', 'chromium', 'chromium-headless-shell'], path: npxBrowsers, skipGc: '1' });
 // Second run hits fast index: zero npx calls.
 const secondNpx = run(lockOnly, ['browser-install', '--json'], join(base, 'global/rer.mjs'), npxEnv);
 assert.equal(secondNpx.status, 0, secondNpx.stdout + secondNpx.stderr);
 assert.deepEqual(JSON.parse(secondNpx.stdout.trim()), {
  version: '1.64.0', browsersPath: npxBrowsers, installed: [], skipped: ['chromium', 'chromium-headless-shell'],
 });
 assert.equal((await readFile(npxLog, 'utf8')).trim().split('\n').length, 1, 'indexed no-op skips npx completely');
 // Externally populated cache (index removed): probes --dry-run, skips install.
 await rm(join(npxBrowsers, '.rer-playwright-versions.json'));
 const externalNpx = run(lockOnly, ['browser-install', '--json'], join(base, 'global/rer.mjs'), npxEnv);
 assert.equal(externalNpx.status, 0, externalNpx.stdout + externalNpx.stderr);
 assert.deepEqual(JSON.parse(externalNpx.stdout.trim()), {
  version: '1.64.0', browsersPath: npxBrowsers, installed: [], skipped: ['chromium', 'chromium-headless-shell'],
 });
 const npxCalls3 = (await readFile(npxLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
 assert.equal(npxCalls3.length, 2);
 assert.ok(npxCalls3[1].args.includes('--dry-run'), 'probes --dry-run without running install');

 // Global launcher routes browser-install to its own dispatcher even when a seed pins an older rer (0.2.134).
 const oldPinSeed = join(biRoot, 'old-pin-seed');
 await mkdir(join(oldPinSeed, 'node_modules/@runeditrun'), { recursive: true });
 await symlink(dirname(fileURLToPath(import.meta.resolve('rer-legacy-fixture/package.json'))), join(oldPinSeed, 'node_modules/@runeditrun/rer'), 'dir');
 await writeFile(join(oldPinSeed, 'OPERATIONS.json'), JSON.stringify({ version: 2, project: 'example/old-pin', seedContract: { version: 1, profile: 'first-party', adapter: 'adapter.mjs' }, commands: {} }));
 await writeFile(join(oldPinSeed, 'package.json'), JSON.stringify({ devDependencies: { '@runeditrun/rer': '0.2.134', playwright: '1.64.0' } }));
 const oldPinRun = run(oldPinSeed, ['browser-install', '--json'], join(base, 'global/rer.mjs'), npxEnv);
 assert.equal(oldPinRun.status, 0, oldPinRun.stdout + oldPinRun.stderr);
 assert.deepEqual(JSON.parse(oldPinRun.stdout.trim()), {
  version: '1.64.0', browsersPath: npxBrowsers, installed: [], skipped: ['chromium', 'chromium-headless-shell'],
 });
});

test('parsing rejects every unsupported flag, missing value, invalid host/port and duplicate before effects', () => {
 for (const verb of [...Object.keys({...verbs, ...authoringVerbs}), 'browser-install', 'logs']) assert.throws(() => parse([verb, '--unknown']), error => error.exitCode === 2);
 assert.equal(browserInstallVerb.bootstrap, 'never');
 for (const mode of ['recorder', 'none']) assert.equal(parse(['smoke', '--local', mode]).local, mode);
 for (const args of [['--local', 'rer'], ['--local', 'none', '--environment', 'production']]) assert.throws(() => parse(['smoke', ...args]));
 for (const argv of [['dev', '--port'], ['dev', '--port', '0'], ['dev', '--port', '65536'], ['dev', '--port', '1.5'], ['setup', '--owner-email', 'owner name <a@b.test>'], ['check', '--profile', 'independent'], ['dev', '--json', '--json']]) assert.throws(() => parse(argv), error => error.exitCode === 2);
 for (const host of ['0.0.0.0', '::', 'example.test', '[::1]']) assert.throws(() => parse(['dev', '--host', host]), error => error.exitCode === 4);
 assert.equal(parse(['dev', '--', '--port', '08787']).port, 8787);
 assert.equal(parse(['dev', '--host', '::1']).host, '::1');
 assert.equal(parse(['deploy', '--demo', '--remove']).remove, true);
 assert.equal(parse(['deploy', '--demo', '--remove', '--dry-run']).dryRun, true);
 assert.throws(() => parse(['deploy', '--put-back']), error => error.exitCode === 2);
 assert.throws(() => parse(['deploy', '--put-back', 'previous']), error => error.exitCode === 2);
 const restored = '93bb4fe2-5687-4239-bcb7-4d9bb0cbd7d5';
 assert.equal(parse(['deploy', '--put-back', restored]).putBack, restored);
 assert.throws(() => parse(['deploy', '--demo', '--remove', '--env-file', 'file']), /takes only --environment, --dry-run and --remove:/);
 assert.deepEqual(parse(['refresh-base', '--copy', 'vendor,legacy/door', '--copy', 'vendor/business']).copy,
  ['vendor,legacy/door', 'vendor/business']);
 assert.throws(() => parse(['refresh-base']), /Provide --ref/);
 assert.throws(() => parse(['refresh-base', '--copy', 'vendor/door', '--base-archive', '../archive']), /Provide --ref/);
 for (const flag of ['--repo', '--output', '--env-file', '--artifact', '--key-file', '--anchors', '--anchor-out']) {
  assert.deepEqual(releasePaths([flag, 'some file', '--cwd', 'checkout']), [flag, resolve('checkout', 'some file')]);
 }
 assert.deepEqual(releasePaths(['--ref', 'main', '--cwd', 'checkout']), ['--ref', 'main']);
 assert.throws(() => releasePaths(['--cwd']), /directory is required/);
 assert.throws(() => releasePaths(['--repo', '--cwd', 'checkout', 'other']), /value is required for --repo/);
});

test('independent execution needs no package, edition, pnpm, installer or Base runtime and preserves raw argv for verify and dev', async t => {
 const p = await project(t);
 const args = ['two words', '; touch injected', '$(printf injected)', '--unknown-option', '--cwd', 'project-owned', '--json'];
 const result = p.run(['verify', '--json', '--', ...args]);
 assert.equal(result.status, 0, result.stderr);
 const output = events(result); assert.equal(output.length, 1); assert.equal(output[0].event, 'result');
 assert.deepEqual(output[0], { version: 1, verb: 'verify', event: 'result', ok: true, exitCode: 0, childExitCode: 0, signal: null });
 assert.deepEqual(JSON.parse(result.stderr.split('\n').find(line => line.startsWith('['))), args);
 assert.deepEqual((await readdir(p.root)).sort(), ['OPERATIONS.json', 'task.mjs']);
 const describe = () => {
  const result = p.run(['describe', '--json']);
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return JSON.parse(result.stdout);
 };
 assert.equal(describe().regionalSetup, undefined);
 const regionalSetup = { path: '/app/settings', countries: ['AU'], currencies: ['AUD'], taxProfiles: { AU: ['GST'] } };
 await writeFile(join(p.root, 'seed.json'), JSON.stringify({ id: 'example', regionalSetup }));
 assert.deepEqual(describe().regionalSetup, regionalSetup);

 p.descriptor.commands.dev = p.descriptor.commands.verify; await p.save();
 const devArgs = ['--port', 'project-owned', '--host', '0.0.0.0', '--help', 'two words'];
 const dev = p.run(['dev', '--json', '--', ...devArgs]);
 assert.equal(dev.status, 0, dev.stderr);
 assert.deepEqual(JSON.parse(dev.stderr.split('\n').find(line => line.startsWith('['))), devArgs);
 assert.deepEqual(events(dev).map(event => event.event), ['result']);
 assert.equal(p.run(['dev', '--host', '0.0.0.0', '--json']).status, 2, 'only common flags belong to the independent wrapper');
 await mkdir(join(p.root, 'migrations'));
 await writeFile(join(p.root, 'migrations', '0001.sql'), 'CREATE TABLE readings(id INTEGER);');
 await writeFile(join(p.root, 'statements.json'), JSON.stringify({ statements: [{ name: 'readings', sql: 'SELECT id FROM readings' }] }));
 const size = run(join(p.root, '..'), ['size', '--migrations', 'migrations', '--cwd', p.root, '--statements', 'statements.json', '--json'], cli, p.env);
 assert.equal(size.status, 0, size.stdout + size.stderr);
 assert.deepEqual(events(size).at(-1).statements.map(({ name, ok }) => ({ name, ok })), [{ name: 'readings', ok: true }]);
 await childCheckoutLink(t);
});

async function childCheckoutLink(t) {
 const caller = await mkdtemp(join(tmpdir(), 'rer-queued-checkout-'));
 t.after(() => rm(caller, { recursive: true, force: true }));
 const env = await isolatedQueue(t, { ...environment(), RER_JOBS_SLOTS: '1', RER_JOBS_POLL_MS: '50' });
 const { createQueue } = await import('../modules/job-queue/index.mjs');
 const queue = await createQueue({ env });
 const stop = new AbortController();
 const first = join(caller, 'first'), second = join(caller, 'second'), selected = join(caller, 'selected');
 for (const [root, status] of [[first, 0], [second, 17]]) {
  await mkdir(root);
  await writeFile(join(root, 'task.mjs'), `process.exit(${status});`);
  await writeFile(join(root, 'OPERATIONS.json'), JSON.stringify({
   version: 2, project: 'example/seed', runtime: { requirements: [] }, requiredEnvironment: [],
   commands: { verify: { argv: ['node', 'task.mjs'], inputs: ['task.mjs'], effects: 'Check the selected checkout.' } },
  }));
 }
 await symlink(first, selected, 'dir');
 const { promise: admitted, resolve: admit } = Promise.withResolvers();
 const blockedUntil = AbortSignal.any([stop.signal, AbortSignal.timeout(20000)]);
 const blocker = queue.run([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { cwd: caller, env, signal: blockedUntil, onStarted: admit });
 try {
  const result = await Promise.race([admitted, blocker]);
  assert.equal(result?.repository, await realpath(caller));
  const child = spawn(process.execPath, [cli, 'verify', '--cwd', 'selected', '--json'], {
   cwd: caller, env, stdio: ['ignore', 'pipe', 'pipe'], signal: AbortSignal.timeout(20000),
  });
  const closed = once(child, 'close');
  void closed.catch(() => {});
  let stderr = '', swapped = false;
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  for await (const line of createInterface({ input: child.stdout })) {
   if (JSON.parse(line).event === 'waiting' && !swapped) {
    await rm(selected);
    await symlink(second, selected, 'dir');
    swapped = true;
    stop.abort('SIGTERM');
   }
  }
  assert.equal(swapped, true, stderr);
  assert.equal((await closed)[0], 0, stderr);
 } finally {
  stop.abort('SIGTERM');
  try { await blocker; } finally { await queue.close(); }
 }
 await rm(selected);
 await symlink(first, selected, 'dir');
 await writeFile(join(first, '.node-version'), process.versions.node + '\n');
 const restart = join(caller, 'restart.mjs');
 await writeFile(restart, `
  import { unlinkSync, symlinkSync } from 'node:fs';
  import { main } from ${JSON.stringify(new URL('./main.mjs', import.meta.url).href)};
  import { parse } from ${JSON.stringify(new URL('./parse.mjs', import.meta.url).href)};
  import { selectNodeRuntime } from ${JSON.stringify(new URL('./node-runtime.mjs', import.meta.url).href)};

  const argv = process.argv.slice(2);
  if (process.env.RER_NODE_BINARY) process.exitCode = await main();
  else {
   Object.defineProperty(process.versions, 'node', { value: '20.0.0' });
   const result = await selectNodeRuntime(parse(argv), argv, { event() {
    unlinkSync(${JSON.stringify(selected)});
    symlinkSync(${JSON.stringify(second)}, ${JSON.stringify(selected)}, 'dir');
   } });
   process.exitCode = result.exitCode;
  }
 `);
 const restarted = run(caller, ['verify', '--cwd', 'selected', '--json'], restart, { ...env, CI: 'true', PATH: `${dirname(process.execPath)}:${env.PATH}` });
 assert.ifError(restarted.error);
 assert.equal(restarted.status, 0, restarted.stdout + restarted.stderr);
}

test('independent missing command, file, outside input and disabled required loop fail visibly', async t => {
 const p = await project(t);
 assert.equal(p.run(['build', '--json']).status, 4);
 // An executable outside the checkout, or a link that leads out of it, is refused.
 const [program] = p.descriptor.commands.verify.argv;
 p.descriptor.commands.verify.argv[0] = '../outside-program'; await p.save(); assert.equal(p.run(['verify', '--json']).status, 4);
 p.descriptor.commands.verify.argv[0] = 'bin/linked'; await mkdir(join(p.root, 'bin')); await symlink(process.execPath, join(p.root, 'bin/linked')); await p.save();
 assert.equal(p.run(['verify', '--json']).status, 4);
 p.descriptor.commands.verify.argv[0] = program;
 p.descriptor.commands.verify.inputs = ['absent.mjs']; await p.save();
 assert.equal(p.run(['verify', '--json']).status, 3);
 assert.equal(p.run(['check', '--json']).status, 1);
 p.descriptor.commands.verify.inputs = ['../outside.mjs']; await p.save(); assert.equal(p.run(['verify', '--json']).status, 2);
 p.descriptor.commands.verify.inputs = ['task.mjs']; p.descriptor.loops = [{ id: 'required-worker', type: 'worker', required: true, enabled: false }]; await p.save(); assert.equal(p.run(['verify', '--json']).status, 3);
});

test('independent commands preserve child failures and diagnose slow or killed queue supervisors; dev names launcher stderr, the failing startup phase and the last readiness status', async t => {
 const p = await project(t);
 const verify = (env = p.env, ...args) => run(p.root, ['verify', '--json', ...args], cli,
  { RER_JOBS_NICE: '0', ...env }, 60000);
 for (const [source, exitCode, childExitCode, signal] of [["process.exit(17)", 17, 17, null], ["process.kill(process.pid,'SIGTERM')", 143, null, 'SIGTERM']]) {
  await writeFile(join(p.root, 'task.mjs'), source);
  const result = verify(); assert.equal(result.status, exitCode, result.error?.message ?? result.stderr);
  const output = events(result); assert.equal(output.length, 2); assert.equal(output[0].event, 'error');
  assert.deepEqual(output[1], { version: 1, verb: 'verify', event: 'result', ok: false, exitCode, childExitCode, signal });
 }
 const preload = pathToFileURL(join(import.meta.dirname, 'fixtures/supervisor-startup.mjs')).href;
 const withSupervisor = mode => verify(
  { ...p.env, TMPDIR: p.env.RER_JOBS_DIR, NODE_OPTIONS: `--import=${preload}`, RER_TEST_SUPERVISOR: mode },
  '--', 'ran after startup');
 await writeFile(join(p.root, 'task.mjs'), "console.log(process.argv[2]);");
 const slow = withSupervisor('slow');
 assert.equal(slow.status, 0, slow.stderr);
 assert.match(slow.stderr, /securing the identity socket/);
 assert.match(slow.stderr, /checking the identity socket/);
 assert.match(slow.stderr, /ran after startup/);
 assert.equal(events(slow).at(-1).ok, true);
 const killed = withSupervisor('killed');
 assert.equal(killed.status, 137, killed.stderr);
 const killedEvents = events(killed);
 assert.equal(killedEvents.length, 2);
 assert.match(killedEvents[0].message, /securing the identity socket.*SIGKILL/);
 assert.match(killedEvents[0].message, /Supervisor interrupted during startup/);
 assert.equal(killedEvents[1].ok, false);
 assert.doesNotMatch(killed.stderr, /ran after startup/);
 // rer pnpm: the checkout's pinned pnpm (a fake one, fetched from a registry on this computer) links from the store
 // node_modules already uses, over any other the caller names, and a pnpm killed by SIGKILL is named with its Node and next step.
 const home = join(p.root, 'home'), cached = join(home, 'pnpm', 'pnpm-10.12.4'), entry = join(cached, 'bin', 'pnpm.cjs'), linked = join(p.root, 'agent-store', 'v10');
 const fake = "const [a] = process.argv.slice(2); if (a === 'config') console.log(process.env.npm_config_store_dir); else process.kill(process.pid, 'SIGKILL');\n";
 applyRerHome({ RER_HOME: home }, p.root);
 const release = join(p.root, 'release');
 for (const folder of [join(release, 'package', 'bin'), join(release, 'package', 'dist'), join(p.root, 'node_modules')]) await mkdir(folder, { recursive: true });
 await writeFile(join(release, 'package', 'bin', 'pnpm.cjs'), fake);
 await writeFile(join(release, 'package', 'dist', 'pnpm.cjs'), 'the program');
 await writeFile(join(release, 'package', 'package.json'), JSON.stringify({ version: '10.12.4' }));
 // Like the official Node archive, it names an owner that is nobody here: root's tar would hand the files to that user.
 const packed = spawnSync('tar', ['-czf', 'pnpm.tgz', ...(process.platform === 'darwin' ? ['--uid', '4242', '--gid', '4242'] : ['--owner=4242', '--group=4242']), 'package'], { cwd: release, encoding: 'utf8' });
 assert.equal(packed.status, 0, packed.stderr);
 const tarball = await readFile(join(release, 'pnpm.tgz')), registry = createHttpServer((request, response) => response.end(request.url === '/pnpm.tgz' ? tarball
  : JSON.stringify({ version: '10.12.4', dist: { integrity: `sha512-${createHash('sha512').update(tarball).digest('base64')}`, tarball: `http://${request.headers.host}/pnpm.tgz` } })));
 t.after(() => registry.close()); await once(registry.listen(0, '127.0.0.1'), 'listening');
 const acquire = () => downloadPnpm('10.12.4', undefined, { root: p.root, env: { ...environment(), RER_HOME: home, npm_config_registry: `http://127.0.0.1:${registry.address().port}/` } });
 assert.equal(await acquire(), join(cached, 'shim'));
 await writeFile(join(p.root, 'package.json'), JSON.stringify({ packageManager: 'pnpm@10.12.4' }));
 await writeFile(join(p.root, 'node_modules', '.modules.yaml'), `storeDir: ${linked}\n`);
 const global = join(base, 'global/rer.mjs'), env = { ...p.env, RER_HOME: home, NPM_CONFIG_STORE_DIR: join(p.root, 'other-store') };
 // This user's own copy that is changed or cut off gives way to a verified one in the same command, and leaves nothing beside it.
 const program = join(cached, 'dist', 'pnpm.cjs');
 for (const damage of [() => writeFile(entry, 'changed'), () => rm(entry), () => rm(join(cached, '.rer-verified.json')), () => writeFile(program, 'the pro'), () => rm(program)]) {
  await damage(); assert.equal(await acquire(), join(cached, 'shim'));
  assert.equal(await readFile(entry, 'utf8'), fake); assert.equal(await readFile(program, 'utf8'), 'the program'); assert.deepEqual(await readdir(join(home, 'pnpm')), ['pnpm-10.12.4']);
 }
 // A cache whose place is wrong is refused and says which check failed, and the step it gives works: for the copy, and for the folder above it.
 const refused = check => {
  const result = run(p.root, ['pnpm', 'config', 'get', 'store-dir'], global, env);
  assert.equal(result.status, 3, result.stderr); assert.ok(result.stderr.includes(check), result.stderr);
  const step = /(?:with|Run): ((?:mv|chmod) .*?'(?: '.*?')?)\. Then run/.exec(result.stderr)?.[1];
  assert.equal(spawnSync('sh', ['-c', step ?? 'exit 1']).status, 0, result.stderr);
 };
 await rename(cached, join(home, 'elsewhere')); await symlink(join(home, 'elsewhere'), cached);
 await assert.rejects(acquire(), /pnpm-10\.12\.4 is a link/); refused(`${cached} is a link`); await acquire();
 await chmod(entry, 0o666); refused(`${entry} can be written by other users (mode 666)`); await acquire();
 await chmod(join(home, 'pnpm'), 0o777); refused(`${join(home, 'pnpm')} can be written by other users (mode 777)`);
 // From the folder above, as an agent addresses sibling checkouts: pnpm's own --dir names the checkout.
 const store = run(join(p.root, '..'), ['pnpm', '--dir', p.root, 'config', 'get', 'store-dir'], global, env);
 assert.equal(store.status, 0, store.stderr); assert.equal(store.stdout.trim(), linked);
 const pnpmKilled = run(p.root, ['pnpm', 'add', 'left-pad'], global, env);
 assert.equal(pnpmKilled.status, 137, pnpmKilled.stderr);
 for (const text of ['pnpm add was stopped by SIGKILL', `Package manager: ${entry}`, `Node: ${process.execPath} (v`, 'Looks like ', 'Next: ']) assert.ok(pnpmKilled.stderr.includes(text), `${text}\n${pnpmKilled.stderr}`);
 // A seed's test helper drives rer's commands outside any rer command (no RER_PNPM_ENTRY) with no pnpm or node on
 // PATH, as on a fresh Mac with Node bootstrapped into the workspace: pnpm is still the checkout's verified pin, and
 // pnpm and node both run on the Node rer runs on.
 const { createCommands } = await import(pathToFileURL(join(base, 'onboarding/commands.mjs')).href);
 let helperOutput = '';
 const helper = await createCommands(await mkdtemp(join(p.root, 'helper-')), { logs: [] }, { terminal: text => { helperOutput += text; } });
 const helperEnv = { PATH: join(p.root, 'no-tools'), HOME: process.env.HOME, RER_HOME: home, npm_config_store_dir: linked };
 try {
  await helper.run('Migrating fixture', 'pnpm', ['config', 'get', 'store-dir'], { cwd: p.root, env: helperEnv });
  await helper.run('Node child', 'node', ['-p', 'process.execPath'], { cwd: p.root, env: helperEnv });
 } finally { await helper.closeCommands(); }
 for (const text of [linked, process.execPath]) assert.ok(helperOutput.includes(text), `${text}\n${helperOutput}`);
 const pin = join(p.root, 'node_modules/@runeditrun/rer');
 const pinVersion = '1.0.0';
 const pnpm = spawnSync('pnpm', ['--version'], { encoding: 'utf8' }).stdout.trim();
 await writeFile(join(p.root, '.node-version'), `${process.versions.node}\n`);
 await writeFile(join(p.root, 'package.json'), JSON.stringify({ packageManager: `pnpm@${pnpm}`, engines: { node: process.versions.node }, devDependencies: { '@runeditrun/rer': pinVersion } }));
 p.descriptor.seedContract = {};
 await p.save();
 for (const dir of ['bin', 'global']) await mkdir(join(pin, dir), { recursive: true });
 await writeFile(join(pin, 'package.json'), JSON.stringify({ version: pinVersion }));
 await writeFile(join(pin, 'bin/rer.mjs'), `console.log(JSON.stringify({local:{prepared:false}}));`);
 const launcher = join(pin, 'global/rer.mjs');
 const secrets = ['example-password-value', 'example-token-value', 'example-key-value', 'example-cookie-value', 'example-from-env', 'example-second-cookie'];
 await writeFile(launcher, `
  if (process.argv.includes('--json')) {
   console.log(JSON.stringify({ version: 1, verb: 'dev', event: 'progress', message: 'starting dev' }));
   console.log(JSON.stringify({ version: 1, verb: 'dev', event: 'error', code: 'command_failed', message: 'The delegated build failed.\\nTOKEN=${secrets[1]}', exitCode: 17 }));
   console.log(JSON.stringify({ version: 1, verb: 'dev', event: 'result', ok: false, exitCode: 17 }));
  } else console.log('launcher stdout');
  console.error('Error: The delegated build failed.');
  for (let n = 1; n <= 44; n++) console.error(\`stderr line \${n}\`);
  process.stderr.write('dbPassword="example-');
  setTimeout(() => {
   console.error('password-value"\\nTOKEN=${secrets[1]}\\nAPI_KEY=${secrets[2]}\\nCookie: session=${secrets[3]}; preference=${secrets[5]}');
   console.error(process.env.FIXTURE_SECRET);
   process.exitCode = 17;
  }, 25);
 `);
 const launch = (...args) => run(p.root, ['dev', ...args], global, { ...p.env, FIXTURE_SECRET: secrets[4], RER_NO_UPDATE_CHECK: '1' });
 const result = launch();
 assert.equal(result.status, 17, result.stderr);
 assert.equal(result.stdout.trim(), 'launcher stdout');
 assert.ok(secrets.every(secret => !result.stderr.includes(secret)));
 const diagnostic = result.stderr.split("The checkout's dev launcher stopped (exit 17).")[1];
 assert.ok(diagnostic, 'the launcher exit code is printed');
 const tail = diagnostic.trim().split('\n').slice(1, -1);
 assert.equal(tail.length, 40);
 assert.equal(tail[0], 'stderr line 10');
 assert.ok(tail.slice(-5).every(line => line.endsWith('[redacted]')));
 assert.match(result.stderr, /The delegated build failed\.\nThe checkout's dev launcher stopped/);
 const jsonFailure = launch('--json');
 assert.equal(jsonFailure.status, 17);
 const [progress, error, finished] = events(jsonFailure);
 assert.deepEqual(events(jsonFailure).map(event => event.event), ['progress', 'error', 'result']);
 assert.equal(progress.message, 'starting dev');
 assert.equal(error.code, 'command_failed');
 assert.equal(error.message.split('\n', 1)[0], 'The delegated build failed.');
 assert.equal(finished.ok, false);
 assert.equal(finished.exitCode, jsonFailure.status);
 assert.ok(error.log.endsWith('/launch.log'));
 assert.ok(result.stderr.includes(error.log));
 const captured = await readFile(error.log, 'utf8');
 assert.match(captured, /The delegated build failed\./);
 assert.ok(secrets.every(secret => ![captured, jsonFailure.stdout, jsonFailure.stderr].some(text => text.includes(secret))));
 await writeFile(launcher, 'process.exit(23);');
 const silent = launch();
 assert.equal(silent.status, 23);
 assert.match(silent.stderr, /launcher stopped \(exit 23\)[\s\S]*\(no stderr\)/);
 const silentJson = launch('--json');
 assert.equal(silentJson.status, 23);
 const silentEvents = events(silentJson);
 assert.deepEqual(silentEvents.map(event => event.event), ['error', 'result']);
 assert.equal(silentEvents[0].log, error.log);
 assert.equal(silentEvents[1].exitCode, silentJson.status);
 await managedDevStartup(t);
});

// Managed dev (a first-party checkout) reports the phase it failed in and the last readiness status.
async function managedDevStartup(t) {
 const p=await project(t);
 p.descriptor.seedContract={version:1,profile:'first-party',adapter:'adapter.mjs'};
 p.descriptor.commands.dev=p.descriptor.commands.verify;await p.save();
 const pkg=join(p.root,'package.json'), version=spawnSync('pnpm',['--version'],{encoding:'utf8'}).stdout.trim();
 await writeFile(join(p.root,'.node-version'),`${process.versions.node}\n`);
 await writeFile(join(p.root,'.dev.vars'),'OWNER_EMAIL=owner@example.test\n',{mode:0o600});
 await writeFile(join(p.root,'adapter.mjs'),`
  import { localInstaller } from ${JSON.stringify(pathToFileURL(join(base,'onboarding/adapter.mjs')).href)};
  export const commandAdapter = {
   ...localInstaller({ secrets: {}, start: () => [process.execPath, ['runtime.mjs'], {
    runtimePortHandshake: true, timeoutMs: 3500, intervalMs: 100, stdio: ['ignore','pipe','pipe','ipc'],
    health: '/health?token=example-probe-value',
   }] }), scheduled: false,
  };
 `);
 const dev=(args=[])=>run(p.root,['dev','--json',...args],cli,p.env,60000);
 const failure=(result,status,phase)=>{
  assert.equal(result.status,status,result.stderr||result.stdout);
  const output=events(result);
  assert.ok(output.some(event=>event.event==='startup'&&event.phase===phase),result.stdout);
  assert.ok(!output.some(event=>event.event==='ready'));
  const message=output.find(event=>event.event==='error')?.message;
  assert.ok(message?.includes(`Dev startup failed during ${phase}`),message);
  return message;
 };
 await writeFile(pkg,JSON.stringify({packageManager:'pnpm@*'}));
 assert.match(failure(dev(),3,'install'),/exact pnpm version/);
 await writeFile(pkg,JSON.stringify({packageManager:`pnpm@${version}`}));

 const holder=createServer();
 await new Promise(resolve=>holder.listen(0,'127.0.0.1',resolve));
 try {
  const {port}=holder.address();
  assert.match(failure(dev(['--port',String(port)]),4,'bind'),new RegExp(`Port ${port} .*use`));
 } finally { await new Promise(resolve=>holder.close(resolve)); }

 // A port still held by this checkout's setup server names the holder and the exact next command.
 const setupHolder=spawn(process.execPath,['-e','import("node:net").then(({createServer})=>{const s=createServer();s.listen(0,"127.0.0.1",()=>console.log(s.address().port));setInterval(()=>{},60000);})'],{cwd:p.root,stdio:['ignore','pipe','ignore']});
 const setupPort=Number((await once(setupHolder.stdout,'data'))[0].toString().trim());
 await mkdir(join(p.root,'.wrangler/local-operation'),{recursive:true,mode:0o700});
 const setupLock=join(p.root,'.wrangler/local-operation/active.json');
 try {
  // busyPortMessage identifies a setup server while its lock is active (as settleSavedPort sees it).
  await writeFile(setupLock,JSON.stringify({action:'setup',checkout:await realpath(p.root),startedAt:new Date().toISOString(),pid:setupHolder.pid,token:'test-setup'}));
  const {busyPortMessage}=await import('./port.mjs');
  const heldBySetup=await busyPortMessage({port:setupPort,host:'127.0.0.1',root:p.root,saved:true});
  assert.match(heldBySetup,new RegExp(`setup server.*PID ${setupHolder.pid}`));
  assert.match(heldBySetup,new RegExp(`kill ${setupHolder.pid}.*dev --port ${setupPort}`));
  // Once setup's lock is gone, an earlier process still running in this checkout names the holder and next command too.
  await rm(setupLock,{force:true});
  const heldByLeftover=await busyPortMessage({port:setupPort,host:'127.0.0.1',root:p.root,saved:true});
  assert.match(heldByLeftover,new RegExp(`PID ${setupHolder.pid}.*kill ${setupHolder.pid}.*dev --port ${setupPort}`));
  // Off the saved port, a listener that only started here (an agent's browser) does not hold the checkout; one running its code does.
  const {localProcessConflict}=await import('../onboarding/process-diagnostics.mjs');
  assert.equal(await localProcessConflict(p.root),undefined);
  await writeFile(join(p.root,'listen.mjs'),'import("node:net").then(({createServer})=>createServer().listen(0,"127.0.0.1",()=>console.log("up")));');
  const server=spawn(process.execPath,['listen.mjs'],{cwd:p.root,stdio:['ignore','pipe','ignore']});
  try { await once(server.stdout,'data'); assert.equal((await localProcessConflict(p.root))?.pid,server.pid); }
  finally { server.kill('SIGTERM'); await once(server,'exit'); }
 } finally {
  await rm(setupLock,{force:true});
  setupHolder.kill('SIGTERM');
  await once(setupHolder,'exit');
 }

 await checkOwnerLoopback((await import('./fixtures/reference.mjs')).chromium);

 // Owner-entry readiness keeps probing across early browser launch failures until ready or the budget runs out.
 const fakePw=join(p.root,'node_modules/playwright-core');
 await mkdir(join(fakePw,'lib/server/registry'),{recursive:true});
 await writeFile(join(fakePw,'package.json'),JSON.stringify({name:'playwright-core',version:'1.0.0',main:'index.js'}));
 await writeFile(join(fakePw,'index.js'),'module.exports={chromium:{}};');
 await writeFile(join(fakePw,'lib/server/registry/index.js'),`module.exports={registry:{findExecutable:()=>({executablePath:()=>${JSON.stringify(process.execPath)}})}};`);
 const savedBudget=process.env.RER_OWNER_READY_TIMEOUT_MS;
 process.env.RER_OWNER_READY_TIMEOUT_MS='900';
 try {
  let recoveredCalls=0;
  await ownerEntryReady(p.root,'http://127.0.0.1:47910/__dev/key#rer-dev=test',undefined,undefined,{
   probe:async()=>{recoveredCalls++;return recoveredCalls===1?{result:{destination:'http://127.0.0.1:47910/__dev/key',last:'browser did not open the entry',client:'Phase: launch',stopped:'Chromium launch failed',observedAt:25,exchanged:false},browserExit:''}:{result:{ready:true},browserExit:''};},
  });
  assert.equal(recoveredCalls,2,'transient early probe failure retries and succeeds within the readiness budget');

  let persistentCalls=0;
  const startedAt=performance.now();
  await assert.rejects(
   () => ownerEntryReady(p.root,'http://127.0.0.1:47910/__dev/key#rer-dev=test',undefined,undefined,{
    probe:async()=>{persistentCalls++;return {result:{destination:'http://127.0.0.1:47910/__dev/key',last:'browser did not open the entry',client:'Phase: launch',stopped:'Chromium launch failed',observedAt:20,exchanged:false},browserExit:''};},
   }),
   error => {
    assert.equal(error.code,'owner_entry_not_ready');
    assert.match(error.message,/within 900 ms/);
    assert.match(error.message,/probe attempts/);
    return true;
   }
  );
  assert.ok(persistentCalls>=2 && performance.now()-startedAt>=850,`expected probing across the full 900 ms budget (calls=${persistentCalls})`);

  // A new server has none of Chromium's system libraries: no retry helps, so the answer comes at once with the install step.
  let libraryCalls=0;
  await assert.rejects(
   () => ownerEntryReady(p.root,'http://127.0.0.1:47910/__dev/key#rer-dev=test',undefined,undefined,{
    probe:async()=>{libraryCalls++;return {result:{stopped:'Chromium launch failed',observedAt:20},browserExit:'exit code 127, missing browser system library'};},
   }),
   error => error.code==='browser_libraries_missing' && / pnpm exec node node_modules\/playwright-core\/cli\.js install-deps chromium /.test(error.message)
  );
  assert.equal(libraryCalls,1);

  const aborted=new AbortController();
  let abortedCalls=0;
  await assert.rejects(
   () => ownerEntryReady(p.root,'http://127.0.0.1:47910/__dev/key#rer-dev=test',aborted.signal,undefined,{
    probe:async()=>{abortedCalls++;aborted.abort(new Error('app exited'));return {result:{stopped:'Chromium disconnected',observedAt:10},browserExit:''};},
   }),
   /app exited/
  );
  assert.equal(abortedCalls,1,'an aborted signal stops probing at once');
 } finally {
  if(savedBudget===undefined)delete process.env.RER_OWNER_READY_TIMEOUT_MS;
  else process.env.RER_OWNER_READY_TIMEOUT_MS=savedBudget;
  await rm(join(p.root,'node_modules'),{recursive:true,force:true});
 }

 await writeFile(join(p.root,'runtime.mjs'),`
  process.send({type:'rer-startup-phase',phase:'build'});
  console.error('vite config could not load');
  process.exitCode=19;
  process.disconnect();
 `);
 assert.match(failure(dev(),1,'build'),/exit 19[\s\S]*vite config could not load/);

 await writeFile(join(p.root,'runtime.mjs'),`
  import { createServer } from 'node:http';
  const server=createServer((req,res)=>{res.writeHead(503);res.end('fixture unavailable');});
  server.listen(0,'127.0.0.1',()=>process.send({type:'rer-listening',requestedPort:0,port:server.address().port}));
 `);
 const timedOut=dev(['--detach']);
 const message=failure(timedOut,1,'ready probe');
 assert.match(message,/readiness deadline exceeded/);
 assert.match(message,/GET http:\/\/127\.0\.0\.1:\d+\/health\b/);
 assert.match(message,/Last status: HTTP 503/);
 assert.ok(!timedOut.stdout.includes('example-probe-value'));
}

// A door taken from another rer than the pinned one: the failed check names the rer it needs.
async function checkDoorRelease(directory) {
 const source = join(directory, 'door-base'), tool = join(directory, 'door-tool'), door = 'src/modules/agent-door';
 const git = (cwd, ...args) => { const done = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'tag.gpgSign=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }); assert.equal(done.status, 0, done.stderr); return done.stdout.trim(); };
 const release = async (version, text, tagged = true) => {
  for (const [path, value] of [['global/package.json', JSON.stringify({ version })], ['modules/agent-door/index.ts', text]]) { await mkdir(dirname(join(source, path)), { recursive: true }); await writeFile(join(source, path), value); }
  git(source, 'add', '.'); git(source, 'commit', '-qm', version); if (tagged) git(source, 'tag', '-a', `rer-v${version}`, '-m', version);
  return git(source, 'rev-parse', 'HEAD');
 };
 await mkdir(source); git(source, 'init', '-q');
 const older = await release('1.2.9', 'export const door = 1;\n'), newer = await release('1.2.10', 'export const door = 2;\n'), between = await release('1.2.10', 'export const door = 3;\n', false);
 await mkdir(join(tool, door), { recursive: true }); git(tool, 'init', '-q');
 await writeFile(join(tool, 'package.json'), JSON.stringify({ devDependencies: { '@runeditrun/rer': '1.2.9' } }));
 await writeFile(join(tool, door, 'index.ts'), 'export const door = 1;\n'); git(tool, 'add', '.');
 const authoring = (...args) => { const done = spawnSync(process.execPath, [join(base, 'edition-authoring/cli.mjs'), ...args, '--base', source], { cwd: tool, encoding: 'utf8' }); assert.equal(done.status, 0, done.stderr); };
 const recorded = async () => JSON.parse(await readFile(join(tool, 'base-copies.json'), 'utf8'));
 authoring('record-base', door, 'modules/agent-door', older);
 assert.deepEqual((await recorded()).copies[0].rerRelease, { version: '1.2.9', revision: older });
 assert.equal(doorRelease(tool, '1.2.9'), '');
 authoring('refresh-base', newer);
 assert.match(doorRelease(tool, '1.2.9'), /is the one of rer 1\.2\.10, so this tool needs rer 1\.2\.10: \S.* pnpm add --save-dev --save-exact @runeditrun\/rer@1\.2\.10$/);
 assert.match(doorRelease(tool, '1.3.0'), /needs rer 1\.2\.10, or the door of rer 1\.3\.0/);
 const kept = await recorded(); kept.copies[0].revision = between;
 await writeFile(join(tool, 'base-copies.json'), JSON.stringify(kept));
 assert.match(doorRelease(tool, '1.2.9'), new RegExp(`at commit ${between}.*git tag --contains ${between} `), 'an older rer that moved only the revision leaves no wrong version');
 kept.copies[0].revision = newer; await writeFile(join(tool, 'base-copies.json'), JSON.stringify(kept)); authoring('refresh-base', between);
 assert.equal((await recorded()).copies[0].rerRelease, undefined);
}

test('explicit profile enforcement cannot be bypassed by deleting the marker', async t => {
 const p = await project(t);
 const result = p.run(['check', '--profile', 'first-party', '--json']);
 assert.equal(result.status, 1); const report = events(result).at(-1);
 assert.ok(report.clauses.some(c => c.id === 'SC-09.profile' && !c.ok));
 for (const key of ['node-file', 'node-engine', 'pnpm']) assert.ok(report.clauses.some(c => c.id === 'SC-02.' + key && !c.ok));
});

test('check holds each operator-auth copy runtime group to its pin while preserving historical migrations', async t => {
 const p = await project(t);
 const sources = (await inventory(base, ['modules/operator-auth'])).filter(path => !path.endsWith('.md'));
 const group = async (directory, revision) => {
  const copy = { path: directory, originPath: 'modules/operator-auth', revision, files: {} };
  for (const path of sources) {
   const local = directory + path.slice('modules/operator-auth'.length);
   await mkdir(join(p.root, local, '..'), { recursive: true }); await cp(join(base, path), join(p.root, local));
   copy.files[local] = createHash('sha256').update(await readFile(join(base, path))).digest('hex');
  }
  return copy;
 };
 const app = await group('vendor/base/operator-auth', 'a'.repeat(40)), cliGroup = await group('scripts/base-cli/modules/operator-auth', 'c'.repeat(40));
 const record = (...copies) => writeFile(join(p.root, 'base-copies.json'), JSON.stringify({ schemaVersion: 1, copies }));
 await record(app, cliGroup);
 const auth = () => events(p.run(['check', '--profile', 'first-party', '--json'])).at(-1).clauses.filter(c => c.id.startsWith('SC-05.auth-copy.'));
 const failing = () => auth().filter(c => !c.ok).map(c => [c.id.slice('SC-05.auth-copy.'.length), c.message.split(' ').slice(1, 3).join(' ')]).sort();
 const clean = auth();
 assert.ok(clean.every(c => c.ok), 'an older application revision and a newer CLI revision each match their own pin');
 for (const copy of [app, cliGroup]) for (const path of Object.keys(copy.files)) assert.ok(clean.some(c => c.id === `SC-05.auth-copy.${path}`), path);
 assert.ok(clean.some(c => c.id === 'SC-05.auth-copy.pin') && clean.some(c => c.id === 'SC-05.auth-copy.cli-pin'));
 await writeFile(join(p.root, 'vendor/base/operator-auth/identity/admission.mjs'), '// changed\n', { flag: 'a' });
 await rm(join(p.root, 'vendor/base/operator-auth/accounts/roles.mjs'));
 await writeFile(join(p.root, 'vendor/base/operator-auth/accounts/extra.mjs'), 'export {};\n');
 assert.deepEqual(failing(), [['vendor/base/operator-auth/accounts/extra.mjs', 'is not'], ['vendor/base/operator-auth/accounts/roles.mjs', 'is missing;'], ['vendor/base/operator-auth/identity/admission.mjs', 'differs from']]);
 await writeFile(join(p.root, 'scripts/base-cli/modules/operator-auth/identity/admission.mjs'), '// changed\n', { flag: 'a' });
 await writeFile(join(p.root, 'scripts/base-cli/modules/operator-auth/accounts/extra.mjs'), 'export {};\n');
 assert.ok(failing().some(([id, kind]) => id === 'scripts/base-cli/modules/operator-auth/identity/admission.mjs' && kind === 'differs from'));
 assert.ok(failing().some(([id, kind]) => id === 'scripts/base-cli/modules/operator-auth/accounts/extra.mjs' && kind === 'is not'));
 await rm(join(p.root, app.path), { recursive: true }); await rm(join(p.root, cliGroup.path), { recursive: true });
 await group(app.path, app.revision); await group(cliGroup.path, cliGroup.revision);
 const sqlSource = 'modules/operator-auth/accounts/schema/operator-auth.sql';
 const copiedFile = async (path, revision, originPath = sqlSource) => {
  await mkdir(join(p.root, path, '..'), { recursive: true }); await cp(join(base, sqlSource), join(p.root, path));
  return { path, originPath, revision, files: { [path]: createHash('sha256').update(await readFile(join(p.root, path))).digest('hex') } };
 };
 const migration = await copiedFile('migrations/core/0001_owner.sql', 'b'.repeat(40));
 const laterMigration = await copiedFile('migrations/core/0002_owner.sql', 'd'.repeat(40));
 await record(app, cliGroup, migration, laterMigration);
 assert.ok(auth().every(c => c.ok), 'each historical migration keeps its own revision alongside newer runtime and independently pinned CLI copies');
 const refreshedRuntime = `${app.path}/identity/admission.mjs`;
 await writeFile(join(p.root, refreshedRuntime), '// refreshed runtime\n', { flag: 'a' });
 app.files[refreshedRuntime] = createHash('sha256').update(await readFile(join(p.root, refreshedRuntime))).digest('hex');
 app.revision = 'e'.repeat(40); await record(app, cliGroup, migration, laterMigration);
 assert.ok(auth().every(c => c.ok), 'refreshing the runtime pin leaves historical migration pins and bytes intact');
 for (const copy of [migration, laterMigration]) {
  copy.revision = 'invalid'; await record(app, cliGroup, migration, laterMigration);
  assert.ok(auth().some(c => !c.ok && c.id.includes(copy.path)), 'every migration needs a valid revision');
  copy.revision = 'b'.repeat(40);
  await writeFile(join(p.root, copy.path), '-- drift\n', { flag: 'a' }); await record(app, cliGroup, migration, laterMigration);
  assert.ok(failing().some(([id, kind]) => id === copy.path && kind === 'differs from'));
  await rm(join(p.root, copy.path));
  assert.ok(failing().some(([id, kind]) => id === copy.path && kind === 'is missing;'));
  await cp(join(base, sqlSource), join(p.root, copy.path));
 }
 const runtimeSchema = await copiedFile('vendor/schema.sql', migration.revision);
 await record(app, cliGroup, migration, runtimeSchema);
 assert.equal(auth().find(c => c.id === 'SC-05.auth-copy.pin').ok, false, 'ordinary SQL remains coupled to the runtime revision');
 const cliSchema = await copiedFile('scripts/base-cli/migrations/0001_owner.sql', migration.revision);
 await record(app, cliGroup, migration, cliSchema);
 assert.equal(auth().find(c => c.id === 'SC-05.auth-copy.cli-pin').ok, false, 'numbered SQL in bundled tooling remains coupled to the CLI revision');
 await rm(join(p.root, cliSchema.path));
 const directory = { path: 'migrations/core', originPath: 'modules/operator-auth/accounts/schema', revision: migration.revision, files: { ...migration.files, ...laterMigration.files } };
 await record(app, cliGroup, directory);
 assert.ok(auth().every(c => c.ok), 'numbered migrations inside a directory record also retain their historical pin');
 directory.files[migration.path] = null; await record(app, cliGroup, directory);
 assert.ok(auth().some(c => !c.ok && c.id.includes(migration.path)), 'a migration cannot omit its content digest');
 directory.files[migration.path] = migration.files[migration.path];
 await writeFile(join(p.root, 'migrations/core/0003_unrecorded.sql'), '-- unrecorded\n');
 assert.ok(auth().some(c => !c.ok && c.id.endsWith('0003_unrecorded.sql')), 'directory records name unrecorded migration files');
 await rm(join(p.root, 'migrations/core/0003_unrecorded.sql'));
 await record(app, cliGroup, { ...migration, files: {} });
 assert.ok(auth().some(c => !c.ok && c.id.includes(migration.path)), 'an empty migration record cannot bypass byte verification');
 for (const name of ['composition.lock.json', 'foundation.lock.json']) {
  const lock = { ...(name === 'composition.lock.json' ? { repositories: { base: { commit: migration.revision } } } : { base: { commit: migration.revision } }), files: { [migration.path]: { source: sqlSource, sha256: migration.files[migration.path] } } };
  const saveLock = () => writeFile(join(p.root, name), JSON.stringify(lock));
  await record(app, cliGroup); await saveLock();
  assert.ok(auth().every(c => c.ok), `${name} retains an older migration independently of current runtime`);
  delete lock.files[migration.path].sha256; await saveLock();
  assert.ok(auth().some(c => !c.ok && c.id.includes(migration.path)), `${name} must not silently discard a missing digest`);
  lock.files[migration.path].sha256 = migration.files[migration.path];
  lock.files[runtimeSchema.path] = { source: sqlSource, sha256: runtimeSchema.files[runtimeSchema.path] }; await saveLock();
  assert.equal(auth().find(c => c.id === 'SC-05.auth-copy.pin').ok, false, `${name} still detects mixed runtime pins`);
  const nested = await copiedFile(`${app.path}/migrations/0001_owner.sql`, app.revision);
  lock.files = Object.fromEntries(Object.entries({ ...app.files, ...nested.files }).map(([path, sha256]) => [path, { source: 'modules/operator-auth' + path.slice(app.path.length), sha256 }]));
  (lock.repositories?.base ?? lock.base).commit = app.revision;
  await record(cliGroup, migration); await saveLock();
  assert.ok(auth().every(c => c.ok), `${name} checks runtime and numbered SQL files within the same copied directory`);
  (lock.repositories?.base ?? lock.base).commit = 'invalid'; await saveLock();
  assert.ok(auth().some(c => !c.ok && c.id.includes(nested.path)), `${name} validates each migration's inherited revision`);
  (lock.repositories?.base ?? lock.base).commit = app.revision;
  lock.files[nested.path].sha256 = null; await saveLock(); await rm(join(p.root, nested.path));
  assert.ok(failing().some(([id, kind]) => id === nested.path && kind === 'is missing;'), 'a missing file and missing digest never count as matching bytes');
  await rm(join(p.root, name));
 }
});

test('portable CLI source inventory is deterministic and independent execution works outside Base', async t => {
 const p = await project(t); await exportCLI(base, p.root);
 await cp(join(base, 'onboarding'), join(p.root, 'scripts/base-onboarding'), { recursive: true });
 const receipt = JSON.parse(await readFile(join(p.root, 'scripts/base-cli/inventory.json'), 'utf8'));
 assert.deepEqual(Object.keys(receipt.files), await inventory(base));
 assert.equal(receipt.onboarding, '../base-onboarding');
 // The recorded cliVersion names the commit the copy was exported from, which
 // a copy committed with its source can only name as an earlier one.
 const { cliVersion: _committed, ...committed } = JSON.parse(await readFile(join(base, 'default-seed/scripts/base-cli/inventory.json'), 'utf8')), { cliVersion: _exported, ...exported } = receipt;
 assert.deepEqual(committed, exported, "default-seed's CLI copy is current: regenerate it with node scripts/export-cli.mjs default-seed");
 await checkExportedReviewPages(p.root);
 // A command copied from the portable server's ready note runs in the original
 // shell. Parse its words there, without downloading a second launcher.
 const caller = await realpath(p.root), checkout = join(caller, '--Team work'), cache = join(caller, "team's cache");
 await mkdir(checkout);
 const env = { ...p.env, RER_RESTART_FROM: caller, npm_config_cache: cache, npm_command: 'exec', npm_lifecycle_event: 'npx' };
 for (const verb of ['dev', 'preview']) {
  const note = execFileSync(process.execPath, ['--input-type=module', '-e', `
   import { lifetimeNote } from '../scripts/base-cli/cli/local-run.mjs';
   console.log(lifetimeNote({ quietSeconds: null }, process.argv[1]));
  `, verb], { cwd: checkout, encoding: 'utf8', env });
  const command = note.match(/npx .+? --cwd (?:'[^']*'|[^\s'])+/)?.[0];
  assert.ok(command);
  const words = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${command}`], { cwd: caller, encoding: 'utf8', env }).trimEnd().split('\n');
  assert.equal(resolve(caller, words[words.indexOf('--cache') + 1]), cache);
  assert.equal(words.at(-3), verb);
  assert.ok(!words.at(-1).startsWith('--'));
  assert.equal(resolve(caller, words.at(-1)), checkout);
 }
 for (const mode of ['preview', 'demo']) {
  await checkNativeOpen(t, join(p.root, 'scripts/base-cli'), join(p.root, mode), mode === 'demo');
 }
 assert.equal(p.run(['verify', '--json', '--', 'portable argument'], join(p.root, 'scripts/rer.mjs')).status, 0);
 assert.equal(p.run(['release', '--bad'], join(p.root, 'scripts/rer.mjs')).status, 2);
 assert.ok(!(await readdir(join(p.root, 'scripts/base-cli'))).includes('onboarding'));
});

test('a shared queue keeps a running job when ps is refused, and cancellation drains its descendants', async t => {
 if (process.platform === 'linux') await (await import('./fixtures/zombie-probe.mjs')).assertZombieCleanup(t);
 const p = await project(t);
 const env = { ...p.env, RER_JOBS_SLOTS: '1', RER_JOBS_MAX_WAIT_SECONDS: '0' };
 await writeFile(join(p.root, 'task.mjs'), `
  import { spawn } from 'node:child_process';
  import { writeFileSync } from 'node:fs';
  if (process.argv[2] === 'contender') process.exit(0);
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); process.send('ready'); setInterval(() => {}, 1000)"],
   { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
  writeFileSync('owned.json', JSON.stringify([process.pid, child.pid]));
  child.once('message', () => console.log('STARTED'));
  setInterval(() => {}, 1000);
 `);
 const holder = [process.execPath, cli, 'verify', '--json'];
 if (process.platform === 'darwin') holder.unshift('/usr/bin/sandbox-exec', '-p', '(version 1) (allow default) (deny process-exec (literal "/bin/ps"))');
 const child = spawn(holder[0], holder.slice(1), { cwd: p.root, env, stdio: ['ignore', 'pipe', 'pipe'] });
 const done = new Promise(resolve => child.once('close', code => resolve(code)));
 let stdout = '', stderr = ''; child.stdout.on('data', c => { stdout += c; }); child.stderr.on('data', c => { stderr += c; });
 t.after(async () => { if (child.exitCode === null) child.kill('SIGTERM'); await done; });
 const deadline = Date.now() + 75_000;
 while (!stderr.includes('STARTED') && Date.now() < deadline && child.exitCode === null && child.signalCode === null)
  await new Promise(resolve => setTimeout(resolve, 20));
 assert.match(stderr, /STARTED/, stdout + stderr);
 const owned = JSON.parse(await readFile(join(p.root, 'owned.json'), 'utf8'));

 const statePath = join(env.RER_JOBS_DIR, 'state.json');
 const state = JSON.parse(await readFile(statePath, 'utf8'));
 if (process.platform === 'darwin') assert.equal(state.running[0].owner.start, 'unverified');
 else {
  // Linux reads /proc. Exercise the same persisted lease with its real PID and socket.
  state.running[0].owner.start = 'unverified';
  await writeFile(statePath, JSON.stringify(state));
 }
 const compete = () => run(p.root, ['verify', '--json', '--', 'contender'], cli, env, 75_000);
 const blocked = compete();
 assert.equal(blocked.status, 75, blocked.stdout + blocked.stderr);

 child.kill('SIGINT'); assert.equal(await done, 130);
 const result = events({ stdout }).at(-1); assert.equal(result.exitCode, 130);
 for (const pid of owned) assert.throws(() => process.kill(pid, 0), error => error.code === 'ESRCH');
 const admitted = compete();
 assert.equal(admitted.status, 0, admitted.stdout + admitted.stderr);
});

for (const code of [0, 17]) test(`independent leader exit ${code} and closed pipes still drain a quiet owned descendant`, async t => {
 const p = await project(t);
 await writeFile(join(p.root, 'task.mjs'), `import {spawn} from 'node:child_process';import{writeFileSync}from'node:fs';const c=spawn(process.execPath,['-e',"setInterval(()=>{},1000)"],{stdio:'ignore'});writeFileSync('owned.json',JSON.stringify([process.pid,c.pid]));c.unref();process.exit(${code});`);
 if (process.platform === 'linux' && code === 0) {
  const commands = await createCommands(p.root, {}, {terminal: () => {}});
  const stubborn = [process.execPath, ['-e', "process.on('SIGTERM',()=>{});process.send('ready');setInterval(()=>{},1000)"], {stdio:['ignore','pipe','pipe','ipc']}];
  const refused = commands.spawn('refused', ...stubborn);
  const other = commands.spawn('other', ...stubborn);
  const children = [refused, other];
  const exits = children.map(child => once(child, 'close'));
  t.after(async () => {
   for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
   await Promise.all(exits);
  });
  await Promise.all(children.map(child => once(child, 'message')));
  const kill = process.kill;
  const denied = t.mock.method(process, 'kill', (pid, signal) => {
   if (pid === -refused.pid && signal === 'SIGTERM') throw Object.assign(Error('Permission denied'), {code:'EPERM'});
   return kill(pid, signal);
  });
  try {
   await assert.rejects(commands.closeCommands(), error => error.livePids?.includes(refused.pid));
   assert.equal(pidExists(other.pid), false, 'close waits for other owned groups before reporting a failure');
  } finally {
   denied.mock.restore();
  }
 }
 let owned = [];
 t.after(() => { for (const pid of owned) { try { process.kill(pid, 'SIGKILL'); } catch {} } });
 const result = p.run(['verify', '--json']);
 owned = JSON.parse(await readFile(join(p.root, 'owned.json'), 'utf8'));
 assert.equal(result.status, code, result.stderr); assert.equal(events(result).at(-1).childExitCode, code);
 for (const pid of owned) assert.throws(() => process.kill(pid, 0), error => error.code === 'ESRCH');
 owned = [];
});
