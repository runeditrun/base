import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { isolatedQueue } from './fixtures/queue.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main as launch } from '../global/main.mjs';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';
import { productionSender } from './fixtures/production-sender.mjs';

test('the installed launcher repairs missing relay bindings on a Worker deployed by an older pin without building, and reads setup and deployment files from a parent directory', async t => {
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
});

async function checkCheckoutFiles(t, root) {
 const caller = await realpath(await mkdtemp(join(tmpdir(), 'rer-caller-')));
 t.after(() => rm(caller, { recursive: true, force: true }));
 const env = await isolatedQueue(t, { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, CI: 'true' });
 const launcher = fileURLToPath(new URL('../global/rer.mjs', import.meta.url));
 const run = (...args) => {
  const result = spawnSync(launcher, args, { cwd: caller, env, encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  return { code: result.status, output: result.stdout + result.stderr };
 };
 const cwd = ['--cwd', relative(caller, root)], answers = join(caller, 'company answers.json');
 const declaration = JSON.parse(await readFile(join(root, 'deploy.json'), 'utf8'));
 declaration.publicSettings.push('CHECKOUT_NOTE');
 declaration.secrets.push({ binding: 'SETUP_TOKEN', environment: 'SETUP_TOKEN' });
 await writeFile(join(root, 'deploy.json'), JSON.stringify(declaration));
 const setupManifest = JSON.parse(await readFile(new URL('../default-seed/rer-setup.json', import.meta.url), 'utf8'));
 setupManifest.fields.push(
  { name: 'WORKSPACE_LABEL', label: 'Workspace label', kind: 'text', required: true },
  { name: 'WORKSPACE_REGION', label: 'Workspace region', kind: 'text', required: true });
 const stored = join(root, 'workspace-settings.json');
 await writeFile(stored, JSON.stringify({ WORKSPACE_REGION: 'North' }));
 await writeFile(join(root, 'rer-setup.json'), JSON.stringify(setupManifest));
 await writeFile(join(root, 'adapter.mjs'), `import { readFile, writeFile } from 'node:fs/promises';
 const readAnswers = async path => {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
 };
 const defaults = root => readAnswers(root + '/workspace-settings.json');
 export const commandAdapter = {
  input: { defaults },
  product: 'Fixture', setup: { manifestFile: 'rer-setup.json' }, settings: [],
  run: (root, input) => writeFile(root + '/received-owner', input.OWNER_EMAIL),
  mailOffSignIn: 'rer signin', deploySetupAnswers: ['WORKSPACE_REGION', 'WORKSPACE_LABEL'],
  deploy: Object.assign(async ({ root }) => {
   await writeFile(root + '/deploy-hook-called', 'called');
   const saved = { ...await defaults(root), ...await readAnswers(root + '/.seed/installer/setup-answers.json') };
   return { dryRun: true, note: process.env.CHECKOUT_NOTE, workspace: saved.WORKSPACE_LABEL, region: saved.WORKSPACE_REGION };
  }, { managesHostedOwner: true, declaration: 'deploy.json' })
 };`);
 const file = 'checkout-only.env';
 const deploy = (...flags) => run('deploy', '--env-file', file, ...cwd, '--json', ...flags);
 await writeFile(join(root, file), 'MAIL_PROVIDER=none\nCHECKOUT_NOTE=checkout-value\n', { mode: 0o600 });
 for (const flags of [[], ['--dry-run']]) {
  const needsSetup = deploy(...flags);
  assert.equal(needsSetup.code, 3, needsSetup.output);
  assert.match(needsSetup.output, /rer generates SETUP_TOKEN.*You do not need to supply a value/);
  assert.match(needsSetup.output, /saved setup answers for WORKSPACE_LABEL\. Run .*setup --answers FILE.*first/);
 }
 await writeFile(answers, JSON.stringify({ OWNER_EMAIL: 'from-file@example.test', WORKSPACE_LABEL: 'Test workshop' }), { mode: 0o600 });
 const setup = () => run('setup', ...cwd, '--answers', answers, '--non-interactive', '--json');
 const read = setup();
 assert.equal(read.code, 0, read.output);
 const preflight = read.output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
  .find(event => event.event === 'setup-preflight');
 assert.deepEqual(preflight.generated, ['SESSION_SECRET', 'INSTALLATION_KEY', 'SETUP_TOKEN']);
 assert.match(preflight.message, /rer generates .*SETUP_TOKEN.*You do not need to supply values/);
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
 const dryRun = () => deploy('--dry-run');
 const good = dryRun();
 assert.equal(good.code, 0, good.output);
 assert.match(good.output, /"note":"checkout-value"/);
 assert.match(good.output, /"workspace":"Test workshop"/);
 const receipt = join(root, '.seed/installer/setup-answers.json'), receiptBytes = await readFile(receipt);
 const marker = join(root, 'deploy-hook-called');
 await rm(marker);
 const conflicting = Buffer.from(JSON.stringify({ WORKSPACE_LABEL: 'Other workshop', WORKSPACE_REGION: 'North' }, null, 2));
 await writeFile(stored, conflicting);
 for (const flags of [[], ['--dry-run']]) {
  const result = deploy(...flags);
  assert.equal(result.code, 4, result.output);
  assert.match(result.output, /conflict.*WORKSPACE_LABEL/i);
  assert.doesNotMatch(result.output, /Test workshop|Other workshop/);
  await assert.rejects(readFile(marker), {code:'ENOENT'});
  assert.deepEqual(await readFile(receipt), receiptBytes);
  assert.deepEqual(await readFile(stored), conflicting);
 }
 await writeFile(stored, JSON.stringify({ WORKSPACE_LABEL: 'Test workshop', WORKSPACE_REGION: 'North' }));
 assert.equal(dryRun().code, 0);
 // Older installations kept their choices in the seed's own settings.
 await rm(receipt);
 const installed = { WORKSPACE_LABEL: 'Installed workshop', WORKSPACE_REGION: 'North' };
 await writeFile(stored, JSON.stringify(installed));
 for (const legacy of [dryRun(), deploy()]) {
  assert.equal(legacy.code, 0, legacy.output);
  assert.match(legacy.output, /"workspace":"Installed workshop"/);
  assert.match(legacy.output, /"region":"North"/);
 }
 await writeFile(stored, JSON.stringify({ ...installed, WORKSPACE_REGION: ' ' }));
 const incomplete = dryRun();
 assert.equal(incomplete.code, 3, incomplete.output);
 assert.match(incomplete.output, /saved setup answers for WORKSPACE_REGION\. Run/);
 await writeFile(stored, JSON.stringify(installed));
 await writeFile(join(root, file), 'RER_DEMO=1\n');
 const localOnly = dryRun();
 assert.equal(localOnly.code, 2, localOnly.output);
 assert.match(localOnly.output, /Local-only key RER_DEMO/, localOnly.output);
 await rm(join(root, file));
 await writeFile(join(caller, file), 'RER_DEMO=1\n', { mode: 0o600 });
 const missing = dryRun();
 assert.equal(missing.code, 2, missing.output);
 assert.match(missing.output, /checkout-only\.env.*no such file/i);
}
