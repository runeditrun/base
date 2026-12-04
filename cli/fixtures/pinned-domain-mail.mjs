import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkDomainOwnerSignin } from './domain-owner-signin.mjs';
import { buildPackage } from '../../scripts/rer-package.mjs';
import { main as owner } from '../../modules/deploy-kit/owner-cli.mjs';
import { deployProviderFixture } from './deploy-provider.mjs';

// Exercise the packaged launcher with the actual released hook and no API key for mail.
export async function checkPinnedDomainMail(t, bindings, sender) {
 const f = await deployProviderFixture(t, { vars: { MAIL_PROVIDER: 'none' }, r2: [] });
 const bundle = await mkdtemp(join(tmpdir(), 'rer-domain-launcher-'));
 t.after(() => rm(bundle, { recursive: true, force: true }));
 const archive = await buildPackage(resolve(import.meta.dirname, '../..'), bundle);
 execFileSync('tar', ['-xzf', archive, '-C', bundle]);
 const pin = dirname(fileURLToPath(import.meta.resolve('rer-domain-pin/package.json')));
 await mkdir(join(f.root, 'node_modules/@runeditrun'), { recursive: true });
 await symlink(pin, join(f.root, 'node_modules/@runeditrun/rer'));
 const manifest = join(f.root, 'package.json');
 await writeFile(manifest, JSON.stringify({ ...JSON.parse(await readFile(manifest)), devDependencies: { '@runeditrun/rer': '0.2.190' } }));
 await writeFile(join(f.root, 'adapter.mjs'), `import { ownerDeploy } from '@runeditrun/rer/deploy';
 import { appendFile } from 'node:fs/promises';
 const lifecycle = { run: root => appendFile(root + '/dist/builds', 'build\\n'), settings: {}, hooks: {}, mailOffSignIn: 'rer signin' };
 export const commandAdapter = { ...lifecycle, deploy: ownerDeploy('deploy.json', lifecycle) };`);
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'Use released built-in hook'], { cwd: f.root });
 const envFile = join(f.root, 'deploy.env');
 const answer = `MAIL_PROVIDER=cloudflare\nMAIL_FROM=${sender}\nMAIL_SEND_EMAIL=${JSON.stringify(bindings)}\n`;
 await writeFile(envFile, answer, { mode: 0o600 });
 const argv = process.argv, cwd = process.cwd(), exitCode = process.exitCode;
 try {
  const { main } = await import(pathToFileURL(join(bundle, 'package/global/main.mjs')));
  await main(['deploy', '--cwd', f.root, '--env-file', 'deploy.env', '--json']);
  assert.equal(process.exitCode, 0);
 } finally { process.argv = argv; process.chdir(cwd); process.exitCode = exitCode; }
 const bound = () => f.provider.state.settings.bindings.filter(item => ['EMAIL','MAIL_PROVIDER','MAIL_FROM'].includes(item.name));
 const expected = [
  { type: 'plain_text', name: 'MAIL_PROVIDER', text: 'cloudflare' },
  { type: 'plain_text', name: 'MAIL_FROM', text: sender },
  { type: 'send_email', ...bindings[0] },
 ];
 assert.deepEqual(bound(), expected);
 const writes = f.provider.state.writes.length;
 const buildLog = () => readFile(join(f.root, 'dist/builds'), 'utf8');
 const builds = await buildLog();
 assert.equal(await f.run(), 4, 'an omitted choice cannot switch to the automatic relay or mail off');
 assert.equal(await buildLog(), builds);
 const direct = env => owner(['deploy', '--environment', 'production', '--declaration', 'deploy.json'], env, { cwd: f.root });
 await assert.rejects(direct(process.env), /already has an EMAIL binding/);
 await assert.rejects(direct({ ...process.env, MAIL_PROVIDER: 'cloudflare', MAIL_FROM: sender }), /already has an EMAIL binding/);
 assert.equal(f.provider.state.writes.length, writes);
 assert.deepEqual(bound(), expected);
 await checkDomainOwnerSignin(f.root, bound(), 'owner@workspace.example');
 assert.equal(await f.run('--env-file','deploy.env'), 0, 'retry with the same answer');
 assert.deepEqual(bound(), expected);
 await writeFile(envFile, 'MAIL_PROVIDER=none\n');
 assert.equal(await f.run('--env-file','deploy.env'), 0, 'the owner can explicitly switch mail off');
 assert.ok(!bound().some(item => item.name === 'EMAIL'));
 assert.equal(f.provider.state.secrets.find(item => item.name === 'MAIL_PROVIDER')?.value, 'none');
}
