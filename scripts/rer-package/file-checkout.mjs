// Exercise the installed tarball with a local origin that advertises filters
// but rejects blob:none. Both repositories live in the smoke test's scratch.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exportReference } from '../export-reference.mjs';

export async function checkFileCheckout({ base, directory, env, rer, run }) {
 const source = join(directory, 'local source'), target = join(directory, 'local-copy');
 const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
 const origin = (...args) => git(source, ...args);
 await exportReference(base, source);
 origin('init', '--quiet');
 origin('config', 'uploadpack.allowFilter', 'true');
 origin('config', 'uploadpackfilter.allow', 'false');
 const commit = message => {
  origin('add', '.');
  origin('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', message);
 };
 await writeFile(join(source, 'revision.txt'), 'first');
 commit('Earlier release');
 origin('tag', 'v1.0.0');
 await writeFile(join(source, 'revision.txt'), 'second');
 commit('Current release');

 const trace = join(directory, 'checkout.trace');
 const install = (repo, dest) => run(rer, ['install', pathToFileURL(repo).href, '--dir', dest],
  { cwd: directory, env: { ...env, GIT_TRACE2_EVENT: trace } });
 assert.equal((await install(source, target)).code, 0);
 assert.equal(git(target, 'rev-parse', 'HEAD'), origin('rev-parse', 'HEAD'));
 assert.doesNotMatch(git(target, 'config', '--local', '--list'), /remote\.origin\.(promisor|partialclonefilter)=/);
 git(target, 'checkout', '-q', 'v1.0.0');
 assert.equal(await readFile(join(target, 'revision.txt'), 'utf8'), 'first');
 await writeFile(join(target, 'revision.txt'), 'local edits');
 assert.equal((await install(source, target)).code, 0);
 assert.equal(git(target, 'rev-parse', 'HEAD'), origin('rev-parse', 'v1.0.0'));
 assert.equal(await readFile(join(target, 'revision.txt'), 'utf8'), 'local edits');

 const commands = (await readFile(trace, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  .filter(event => event.event === 'cmd_name').map(event => event.name);
 assert.deepEqual(commands.filter(name => ['clone', 'fetch', 'upload-pack'].includes(name)), ['clone', 'upload-pack']);

 const missing = join(directory, 'missing');
 assert.equal((await install(missing, target)).code, 4);
 assert.equal(await readFile(join(target, 'revision.txt'), 'utf8'), 'local edits');
 const empty = join(directory, 'empty');
 assert.equal((await install(missing, empty)).code, 4);
 await mkdir(empty);
 assert.equal((await install(missing, empty)).code, 4);
 assert.deepEqual(await readdir(empty), []);
}
