import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { checkHookDeclaration } from './fixtures/hook-declaration.mjs';
import { isolatedQueue } from './fixtures/queue.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main as launch } from '../global/main.mjs';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';
import { productionSender } from './fixtures/production-sender.mjs';
import { checkPinnedOwnerInheritance } from './fixtures/pinned-owner-inheritance.mjs';
import { checkPutBackAdditions } from './fixtures/put-back-additions.mjs';
import { checkHookSavedMail } from './fixtures/hook-saved-mail.mjs';
import { checkPinnedDeployMigrations } from './fixtures/pinned-deploy-migrations.mjs';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';

test('the installed launcher repairs missing relay bindings on a Worker deployed by an older pin without building, reads setup and deployment files from a parent directory, and plans a custom installer\'s declaration written in a temporary folder reached through a link, and lets a custom installer\'s saved mail settings follow the ones the Worker holds, and puts back a version across added migrations and the Business grant', async t => {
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
 await checkCheckoutFiles(t, f.root);
 await checkHookDeclaration(t, output);
 await checkHookSavedMail(t, output);
 await checkPinnedDeployMigrations(t);
 await checkPinnedOwnerInheritance(t, output);
 await checkPutBackAdditions(t, output);
});

async function checkCheckoutFiles(t, root) {
 const caller = await realpath(await mkdtemp(join(tmpdir(), 'rer-caller-')));
 t.after(() => rm(caller, { recursive: true, force: true }));
 // A stock Mac's temporary folder, reached through a link: TMPDIR=/var/folders/…/T/ with /var -> private/var.
 await mkdir(join(caller, 'private/var/T'), { recursive: true });
 await symlink('private/var', join(caller, 'var'), 'dir');
 const env = await isolatedQueue(t, { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: join(caller, 'var/T') + '/', CI: 'true' });
 const launcher = fileURLToPath(new URL('../global/rer.mjs', import.meta.url));
 const run = (...args) => {
  const result = spawnSync(launcher, args, { cwd: caller, env, encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  return { code: result.status, output: result.stdout + result.stderr };
 };
 const cwd = ['--cwd', relative(caller, root)], answers = join(caller, 'company answers.json');
 const declaration = JSON.parse(await readFile(join(root, 'deploy.json'), 'utf8'));
 declaration.publicSettings.push('CHECKOUT_NOTE');
 await writeFile(join(root, 'deploy.json'), JSON.stringify(declaration));
 await cp(new URL('../default-seed/rer-setup.json', import.meta.url), join(root, 'rer-setup.json'));
 // As Penny 0.2.8's installer does, the hook writes its declaration under tmpdir() and asks rer's owner CLI for the plan.
 await writeFile(join(root, 'adapter.mjs'), `import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
 import { tmpdir } from 'node:os';
 import { join } from 'node:path';
 import { main as owner } from ${JSON.stringify(new URL('../modules/deploy-kit/owner-cli.mjs', import.meta.url).href)};
 const plan = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'owner-plan-')), path = join(directory, 'declaration.json');
  try {
   await writeFile(path, await readFile(${JSON.stringify(join(root, 'deploy.json'))}), { mode: 0o600 });
   return (await owner(['local-plan', '--declaration', path, '--environment', 'production'], {}, { cwd: ${JSON.stringify(root)} })).plan.worker;
  } catch (error) { return error.message; }
  finally { await rm(directory, { recursive: true, force: true }); }
 };
 export const commandAdapter = {
  product: 'Fixture', setup: { manifestFile: 'rer-setup.json' }, settings: [],
  run: (root, input) => writeFile(root + '/received-owner', input.OWNER_EMAIL),
  mailOffSignIn: 'rer signin',
  deploy: Object.assign(async () => ({ dryRun: true, note: process.env.CHECKOUT_NOTE, planned: await plan() }), { managesHostedOwner: true, declaration: 'deploy.json' })
 };`);
 await writeFile(answers, JSON.stringify({ OWNER_EMAIL: 'from-file@example.test' }), { mode: 0o600 });
 const setup = () => run('setup', ...cwd, '--answers', answers, '--non-interactive', '--json');
 const read = setup();
 assert.equal(read.code, 0, read.output);
 assert.equal(await readFile(join(root, 'received-owner'), 'utf8'), 'from-file@example.test');
 await chmod(answers, 0o644);
 const wide = setup();
 assert.equal(wide.code, 4, wide.output);
 assert.match(wide.output, /chmod 600/);
 await rm(answers);
 const absent = setup();
 assert.equal(absent.code, 3, absent.output);
 assert.ok(absent.output.includes(answers), absent.output);

 // A file named only in the checkout reaches rer's env reader even across a
 // legacy queue re-exec. A namesake in the caller cannot satisfy the request.
 const file = 'checkout-only.env';
 const deploy = () => run('deploy', '--env-file', file, ...cwd, '--dry-run', '--json');
 await writeFile(join(root, file), 'MAIL_PROVIDER=none\nCHECKOUT_NOTE=checkout-value\n', { mode: 0o600 });
 const good = deploy();
 assert.equal(good.code, 0, good.output);
 assert.match(good.output, /"note":"checkout-value"/);
 assert.equal(JSON.parse(good.output.match(/"planned":("[^"]*")/)?.[1] ?? '""'), 'fixture-production', good.output);
 // rer's reader still refuses a file named through the link.
 await writeFile(join(caller, 'private/var/T/declaration.json'), '{}', { mode: 0o600 });
 await assert.rejects(regularBytes(join(caller, 'var/T/declaration.json')), /nonregular-artifact-parent/);
 await writeFile(join(root, file), 'RER_DEMO=1\n');
 const localOnly = deploy();
 assert.equal(localOnly.code, 2, localOnly.output);
 assert.match(localOnly.output, /Local-only key RER_DEMO/, localOnly.output);
 await rm(join(root, file));
 await writeFile(join(caller, file), 'RER_DEMO=1\n', { mode: 0o600 });
 const missing = deploy();
 assert.equal(missing.code, 2, missing.output);
 assert.match(missing.output, /checkout-only\.env.*no such file/i);
}
