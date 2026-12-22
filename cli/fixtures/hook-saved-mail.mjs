import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as launch } from '../../global/main.mjs';
import { deployProviderFixture } from './deploy-provider.mjs';
import { productionSender } from './production-sender.mjs';

// A seed's own hook keeps the settings of its first deploy and refuses others. The owner then changes the mail with
// `rer deploy --set-secret`, which does not run that hook, and deploys the seed's next release.
export async function checkHookSavedMail(t, output) {
 const names = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY'];
 const f = await deployProviderFixture(t, { r2: [], secrets: names.map(name => ({ binding: name, environment: name, optional: true })) });
 await writeFile(join(f.root, 'adapter.mjs'), `
 import { mkdir, readFile, writeFile } from 'node:fs/promises';
 import { ownerDeploy } from ${JSON.stringify(new URL('../deploy.mjs', import.meta.url).href)};
 const lifecycle = { run: async () => {}, settings: {}, hooks: {} }, owner = ownerDeploy('deploy.json', lifecycle);
 const deploy = async context => {
  const path = context.root + '/.rer/deploy/production-secrets.json', given = Object.fromEntries(${JSON.stringify(names)}.map(name => [name, process.env[name]]));
  const saved = await readFile(path, 'utf8').then(JSON.parse, () => undefined);
  if (saved && ${JSON.stringify(names)}.some(name => saved[name] !== given[name])) throw new Error('saved-owner-configuration-conflict');
  await mkdir(context.root + '/.rer/deploy', { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(given), { mode: 0o600 });
  return owner(context);
 };
 export const commandAdapter = { ...lifecycle, deploy: Object.assign(deploy, { declaration: 'deploy.json', managesHostedOwner: true }) };`);
 const commit = message => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', message], { cwd: f.root });
 commit('keep the first settings');
 const settings = key => ({ MAIL_PROVIDER: 'rer', MAIL_FROM: productionSender, MAIL_RELAY_URL: `https://relay.example.test/${key}`, MAIL_API_KEY: `fixture-${key}-credential` });
 const give = values => writeFile(join(f.root, 'deploy.env'), Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join(''), { mode: 0o600 });
 const saved = async () => JSON.parse(await readFile(join(f.root, '.rer/deploy/production-secrets.json'), 'utf8'));
 const held = () => Object.fromEntries(f.provider.state.secrets.filter(row => names.includes(row.name)).map(row => [row.name, row.value]));
 const deploy = (...flags) => { output.length = 0; return f.run('--env-file', 'deploy.env', ...flags); };

 await give(settings('first'));
 assert.equal(await deploy(), 0, output.join(''));
 await give(settings('second'));
 assert.equal(await deploy('--set-secret', names.join(',')), 0, output.join(''));
 await writeFile(join(f.root, 'dist/server/index.js'), 'export default {fetch(){ return new Response() }}');
 const pkg = join(f.root, 'package.json');
 await writeFile(pkg, (await readFile(pkg, 'utf8')).replace('1.4.2', '1.4.3'));
 commit('next release');
 assert.equal(await deploy(), 0, output.join(''));
 assert.deepEqual(held(), settings('second'));
 assert.deepEqual(await saved(), settings('second'));
 assert.match(output.join(''), /this Worker keeps the MAIL_PROVIDER, MAIL_FROM, MAIL_RELAY_URL, MAIL_API_KEY it holds/);
 assert.ok(!output.join('').includes('fixture-second-credential'));

 // Settings the Worker holds only in part would leave its mail in pieces. The installed launcher says so before it hands
 // the deploy to the checkout's older rer.
 const manifest = fileURLToPath(import.meta.resolve('rer-owner-pin/package.json')), { name, version } = JSON.parse(await readFile(manifest, 'utf8'));
 await mkdir(join(f.root, 'node_modules/@runeditrun'), { recursive: true });
 await symlink(dirname(manifest), join(f.root, 'node_modules', name), 'dir');
 await writeFile(pkg, JSON.stringify({ ...JSON.parse(await readFile(pkg, 'utf8')), devDependencies: { [name]: version } }));
 commit('pin an older rer');
 f.provider.state.secrets = f.provider.state.secrets.filter(row => row.name !== 'MAIL_RELAY_URL');
 await give(settings('third'));
 const writes = f.provider.state.writes.length, { argv, exitCode } = process, cwd = process.cwd();
 output.length = 0;
 try {
  await launch(['deploy', '--cwd', f.root, '--env-file', 'deploy.env', '--json']);
  assert.equal(process.exitCode, 4, output.join(''));
 } finally { process.argv = argv; process.chdir(cwd); process.exitCode = exitCode; }
 assert.match(output.join(''), /--set-secret MAIL_PROVIDER,MAIL_FROM,MAIL_RELAY_URL,MAIL_API_KEY\. Nothing was built or uploaded/);
 assert.equal(f.provider.state.writes.length, writes);
 assert.deepEqual(await saved(), settings('second'));
}
