import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deployProviderFixture } from './deploy-provider.mjs';

// The released factory understands domain mail but predates the owner's
// inheritance record. A wrapper must prepare its own declaration every time.
export async function checkPinnedOwnerInheritance(t, output) {
 const manifest = fileURLToPath(import.meta.resolve('rer-owner-pin/package.json'));
 const { name, version } = JSON.parse(await readFile(manifest));
 for (const wrapped of [false, true]) {
  const { root, run, provider } = await deployProviderFixture(t, {
   r2: [], vars: { MAIL_PROVIDER: 'none' }, secrets: [{ binding: 'ALPHA', environment: 'ALPHA' }],
  });
  await mkdir(join(root, 'node_modules/@runeditrun'), { recursive: true });
  await symlink(dirname(manifest), join(root, 'node_modules', name));
  const pkg = join(root, 'package.json');
  await writeFile(pkg, JSON.stringify({ ...JSON.parse(await readFile(pkg)), devDependencies: { [name]: version } }));
  await writeFile(join(root, 'adapter.mjs'), `import { ownerDeploy } from '@runeditrun/rer/deploy';
   import { readFile, writeFile } from 'node:fs/promises';
   const lifecycle = { run: async () => {}, settings: {}, hooks: {}, mailOffSignIn: 'rer signin' };
   const owner = ownerDeploy('${wrapped ? 'dist/resolved.json' : 'deploy.json'}', lifecycle);
   const deploy = ${wrapped} ? Object.assign(async context => {
    const source = JSON.parse(await readFile(context.root + '/deploy.json'));
    source.vars.WRAPPED = 'yes';
    await writeFile(context.root + '/dist/resolved.json', JSON.stringify(source));
    return owner(context);
   }, owner, { declaration: 'deploy.json' }) : owner;
   export const commandAdapter = { ...lifecycle, deploy };`);
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'Use released owner deploy'], { cwd: root });
  const { state } = provider;
  const deploy = async (...args) => {
   output.length = 0;
   return run('--env-file', 'deploy.env', ...args);
  };
  await writeFile(join(root, 'deploy.env'), 'ALPHA=fixture-one\n', { mode: 0o600 });
  assert.equal(await deploy(), 0, output.join(''));
  const first = state.version.id;
  await writeFile(join(root, 'dist/server/index.js'), 'export default {fetch(){ return new Response() }}');
  assert.equal(await deploy(), 0, output.join(''));
  const { receipt } = JSON.parse(await readFile(join(root, '.rer/deploy/production.json')));
  assert.notEqual(state.version.id, first);
  assert.deepEqual(receipt.settingsInheritance, { from: first, to: state.version.id });
  assert.equal(state.secrets.find(row => row.name === 'ALPHA')?.value, 'fixture-one');
  assert.equal(state.settings.bindings.some(row => row.name === 'WRAPPED'), wrapped);
  const writes = state.writes.length;
  assert.equal(await deploy('--version-only'), 4);
  if (wrapped) {
   assert.equal(await deploy('--put-back', first), 4);
   assert.equal(state.writes.length, writes);
  } else {
   assert.equal(state.writes.length, writes);
   assert.equal(await deploy('--put-back', first), 0, output.join(''));
   assert.equal(state.version.id, first);
  }
 }
}
