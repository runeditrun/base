import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main as launch } from '../global/main.mjs';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';
import { productionSender } from './fixtures/production-sender.mjs';

test('the installed launcher repairs missing relay bindings on a Worker deployed by an older pin without building', async t => {
 const mail = { MAIL_PROVIDER: 'rer', MAIL_FROM: productionSender, MAIL_API_KEY: 'fixture-mail-credential' };
 const urls = { MAIL_RELAY_URL: 'https://relay.example.test/send', TEXT_RELAY_URL: 'https://relay.example.test/text' };
 const f = await deployProviderFixture(t, {
  r2: [], publicSettings: ['MAIL_PROVIDER'], vars: { MAIL_PROVIDER: 'resend' },
  secrets: Object.keys(mail).map(binding => ({ binding, environment: binding, optional: true })),
 });
 const installed = fileURLToPath(import.meta.resolve('rer-legacy-fixture/package.json'));
 const oldRoot = dirname(installed), { name, version } = JSON.parse(await readFile(installed, 'utf8'));
 const manifest = join(f.root, 'package.json'), modules = join(f.root, 'node_modules');
 await mkdir(join(modules, '@runeditrun'), { recursive: true });
 await symlink(oldRoot, join(modules, name), 'dir');
 await writeFile(manifest, JSON.stringify({ ...JSON.parse(await readFile(manifest, 'utf8')), devDependencies: { [name]: version } }));
 await writeFile(join(f.root, '.gitignore'), (await readFile(join(f.root, '.gitignore'), 'utf8')) + 'node_modules/\n');
 // As in Lodge, the old preflight sees the URL through the packaging contract, but deploy.json does not bind it.
 await writeFile(join(f.root, 'rer-packaging.json'), JSON.stringify({ artifact: { specInputs: { publicVariableNames: ['MAIL_RELAY_URL'] } } }));
 await writeFile(join(f.root, 'adapter.mjs'), `import { writeFile } from 'node:fs/promises';
 import { ownerDeploy } from '@runeditrun/rer/deploy';
 const lifecycle = {run:async root=>writeFile(root + '/dist/built', ''),settings:{},hooks:{}};
 export const commandAdapter = {...lifecycle,deploy:ownerDeploy('deploy.json',lifecycle)};`);
 execFileSync('git', ['add', 'rer-packaging.json'], { cwd: f.root });
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'pin the legacy controller'], { cwd: f.root });

 const env = Object.entries({ ...mail, ...urls }).map(([key, value]) => `${key}=${value}\n`).join('');
 await writeFile(join(f.root, 'deploy.env'), env, { mode: 0o600 });
 const args = ['deploy', '--cwd', f.root, '--env-file', 'deploy.env', '--json'];
 const output = [];
 for (const stream of [process.stdout, process.stderr]) t.mock.method(stream, 'write', chunk => { output.push(String(chunk)); return true; });
 const { main: oldDeploy } = await import(pathToFileURL(join(oldRoot, 'cli/main.mjs')).href);
 assert.equal(await oldDeploy(args), 0, output.join(''));
 const bound = name => f.provider.state.settings.bindings.some(binding => binding.name === name);
 for (const name of Object.keys(mail)) assert.ok(bound(name));
 for (const name of Object.keys(urls)) assert.ok(!bound(name));
 const built = join(f.root, 'dist/built');
 assert.equal(await readFile(built, 'utf8'), '');
 await writeFile(built, 'legacy build');

 output.length = 0;
 assert.equal(await f.run('--env-file', 'deploy.env'), 4, output.join(''));
 const repair = output.join('').match(/--set-secret ([A-Z_,]+)/)?.[1];
 assert.deepEqual(new Set(repair?.split(',')), new Set([...Object.keys(mail), ...Object.keys(urls)]));
 const argv = process.argv, cwd = process.cwd(), exitCode = process.exitCode;
 output.length = 0;
 try {
  await launch([...args, '--set-secret', repair]);
  assert.equal(process.exitCode, 0, output.join(''));
 } finally {
  process.argv = argv;
  process.chdir(cwd);
  process.exitCode = exitCode;
 }
 for (const [name, url] of Object.entries(urls)) {
  assert.ok(bound(name));
  assert.equal(f.provider.state.secrets.find(secret => secret.name === name)?.value, url);
 }
 assert.equal(await readFile(built, 'utf8'), 'legacy build');
});
