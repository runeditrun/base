import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deployProviderFixture } from './deploy-provider.mjs';
// The installed package's own dispatcher (bin/rer.mjs), as a company's manager runs it: it gives the pin the same
// deploy-kit fixes the `rer` launcher does.
import { main as dispatch } from '../../cli/main.mjs';

export async function checkPinnedDeployMigrations(t) {
 const fixture = await deployProviderFixture(t, { vars: { MAIL_PROVIDER: 'none' }, d1: [{ binding: 'DB' }], r2: [] });
 const { root, provider } = fixture;
 const pin = dirname(fileURLToPath(import.meta.resolve('rer-domain-pin/package.json')));
 const manifest = join(root, 'package.json');
 const { name, version } = JSON.parse(await readFile(join(pin, 'package.json'), 'utf8'));
 await mkdir(join(root, 'node_modules/@runeditrun'), { recursive: true });
 await symlink(pin, join(root, 'node_modules', name));
 await writeFile(manifest, JSON.stringify({ ...JSON.parse(await readFile(manifest, 'utf8')), devDependencies: { [name]: version } }));
 await writeFile(join(root, '.gitignore'), await readFile(join(root, '.gitignore'), 'utf8') + 'node_modules/\n');
 await writeFile(join(root, 'adapter.mjs'), `import { writeFile } from 'node:fs/promises';
 import { ownerDeploy } from '@runeditrun/rer/deploy';
 const lifecycle = { run: async () => {}, settings: {}, hooks: {}, mailOffSignIn: 'rer signin' };
 const upload = ownerDeploy('deploy.json', lifecycle);
 const deploy = Object.assign(async context => {
  await writeFile(context.root + '/dist/wrapper-ran', 'yes');
  return upload(context);
 }, upload);
 export const commandAdapter = { ...lifecycle, deploy };`);
 const data = { '01_records.sql': 'CREATE TABLE records(value TEXT);', '02_value.sql': "INSERT INTO records VALUES ('retained');" };
 await Promise.all(Object.entries(data).map(([name, sql]) => writeFile(join(root, 'migrations/core', name), sql)));
 const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: root });
 git('add', '.');
 git('commit', '-qm', 'Declare custom deploy with pending migrations');

 const output = [], result = Promise.withResolvers();
 const capture = [process.stdout, process.stderr].map(stream => t.mock.method(stream, 'write', chunk => {
  const line = String(chunk);
  output.push(line);
  if (stream === process.stdout && line.startsWith('{')) {
   const event = JSON.parse(line);
   if (event.event === 'result') result.resolve(event);
  }
  return true;
 }));
 const argv = process.argv, cwd = process.cwd(), pwd = process.env.PWD, exitCode = process.exitCode, nodeOptions = process.env.NODE_OPTIONS;
 let timeout;
 try {
  const code = await dispatch(['deploy', '--cwd', root, '--json']);
  assert.ok(code === undefined || code === 0, output.join(''));
  // Released launchers load their dispatcher asynchronously after import.
  const timedOut = new Promise(resolve => { timeout = setTimeout(resolve, 12000); });
  const event = await Promise.race([result.promise, timedOut]);
  assert.equal(event?.ok, true, output.join(''));
  await new Promise(resolve => setImmediate(resolve));
 } finally {
  clearTimeout(timeout);
  for (const spy of capture) spy.mock.restore();
  process.argv = argv; process.chdir(cwd); process.env.PWD = pwd; process.exitCode = exitCode;
  if (nodeOptions === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = nodeOptions;
 }
 assert.equal(await readFile(join(root, 'dist/wrapper-ran'), 'utf8'), 'yes');
 const applied = provider.state.writes.filter(({ path }) => path.endsWith('/import'));
 assert.equal(applied.length, 1, 'both files and their ledger inserts use one D1 import');
 assert.ok(Object.keys(data).every(name => applied[0].body.sql.includes(name)));
 const { db } = provider.state.databases[0];
 assert.equal(db.prepare('SELECT value FROM records').get().value, 'retained');
 assert.deepEqual(db.prepare('SELECT name FROM d1_migrations ORDER BY name').all().map(row => row.name), Object.keys(data));
}
