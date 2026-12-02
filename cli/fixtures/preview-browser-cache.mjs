// This process has a fresh Playwright registry: the pinned library chooses
// its platform paths on first import.
import assert from 'node:assert/strict';
import { access, chmod, mkdir, readFile, rename, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { browserDoctor, checkoutPlaywright } from '../browser-runtime.mjs';
import { reusePreviewChromium } from '../preview-chromium.mjs';

const root = process.argv[2], cache = process.env.PLAYWRIGHT_BROWSERS_PATH;
const registry = checkoutPlaywright(root).registry;
const browser = registry.findExecutable('chromium-headless-shell') ?? registry.findExecutable('chromium');
const binary = browser.executablePath(), version = browser.browserVersion;
const account = join(process.env.XDG_CACHE_HOME, 'ms-playwright');
const revision = join(account, basename(browser.directory));
const source = join(revision, relative(browser.directory, binary));
await mkdir(dirname(source), { recursive: true });
const executable = text => writeFile(source, '#!/bin/sh\necho "Chromium ' + text + '"\n', { mode: 0o700 });
const stillCold = async () => {
 await reusePreviewChromium(root);
 await assert.rejects(access(binary), { code: 'ENOENT' });
};
await executable(version);
await stillCold(); // partial download
await writeFile(join(revision, 'INSTALLATION_COMPLETE'), '');
await rename(revision, revision + '-other');
await stillCold(); // wrong Playwright revision
await rename(revision + '-other', revision);
await executable('0.0.0.0');
await stillCold(); // executable replaced under the correct revision
await executable(version);
await chmod(source, 0o777);
await stillCold();
await chmod(source, 0o700);
const resource = join(revision, 'shared-library');
await writeFile(resource, '');
await chmod(resource, 0o666);
await stillCold();
await unlink(resource);
await symlink(process.execPath, resource);
await stillCold();
await unlink(resource);
process.env.PLAYWRIGHT_BROWSERS_PATH = cache + '-explicit';
await stillCold();
process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const aboveHome = dirname(process.env.HOME);
const originalMode = (await stat(aboveHome)).mode & 0o7777;
try {
 await chmod(aboveHome, 0o777);
 await stillCold();
} finally { await chmod(aboveHome, originalMode); }
await writeFile(source, '#!/bin/sh\nrm -f -- "$0"\necho "Chromium ' + version + '"\n');
await stillCold();
await assert.rejects(access(browser.directory), { code: 'ENOENT' }, 'a missing executable must not publish an installed revision');
await executable(version);
await Promise.all([reusePreviewChromium(root), reusePreviewChromium(root)]);
assert.ok((await browserDoctor(root)).executables.every(item => item.ok));
assert.deepEqual(await readFile(binary), await readFile(source));
