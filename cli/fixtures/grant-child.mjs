import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pinnedNpx } from '../business/pinned-npx.mjs';
import { runChild } from '../business/run-child.mjs';
import { scopeCheckoutJobs } from '../business/checkout-jobs.mjs';
import { createQueue } from '../../modules/job-queue/index.mjs';

export async function grantChildChecks(root) {
 const env = { PATH: process.env.PATH, HOME: root, RER_JOBS_DIR: join(root, 'shared-jobs'),
  npm_config_registry: 'http://127.0.0.1:1', npm_config_fetch_retries: '0' };
 const checkout = join(root, 'seed'), sibling = join(root, 'other-seed'), alias = join(root, 'alias');
 for (const path of [checkout, sibling]) {
  await mkdir(path);
  await writeFile(join(path, 'OPERATIONS.json'), JSON.stringify({ version: 2, seedContract: {} }));
 }
 await symlink(checkout, alias);
 await mkdir(env.RER_JOBS_DIR);
 await writeFile(join(env.RER_JOBS_DIR, 'config.json'), JSON.stringify({ pollMs: 20, loadThreshold: 1e6, minFreeMemoryBytes: 0 }));
 const args = ['deploy', '--dry-run', '--cwd', checkout], version = '0.0.1', spec = '@runeditrun/rer@' + version;
 const cache = join(root, 'npm cache'), command = ['npx', '-y', '--cache', cache, spec, ...args];
 const hash = createHash('sha512').update(spec).digest('hex').slice(0, 16);
 const pkg = join(cache, '_npx', hash, 'node_modules', '@runeditrun', 'rer');
 const manifest = { name: '@runeditrun/rer', version, bin: { rer: 'global/rer.mjs' } };
 await mkdir(join(pkg, 'global'), { recursive: true });
 await writeFile(join(pkg, 'global/rer.mjs'), `console.log(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), dir: process.env.RER_JOBS_DIR, offline: process.env.npm_config_offline, cache: process.env.npm_config_cache, registry: process.env.npm_config_registry }));`);
 await writeFile(join(pkg, 'package.json'), JSON.stringify({ ...manifest, version: '0.0.2' }));
 assert.deepEqual((await pinnedNpx(command, env, root)).command, command);
 assert.equal(await pinnedNpx(['npx', spec.replace(version, 'latest')], env, root), undefined);
 assert.equal(await pinnedNpx(['npx', '--package', spec, 'other'], env, root), undefined);
 await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest));
 assert.deepEqual((await pinnedNpx(command, env, root)).command, command, 'an unexecutable entry stays with npm');
 await chmod(join(pkg, 'global/rer.mjs'), 0o700);
 assert.deepEqual((await pinnedNpx(command, env, root)).command, [process.execPath, join(pkg, 'global/rer.mjs'), ...args]);
 let stdout = '', stderr = '';
 const lease = { kind: 'cloudflare', credential_expires_at: new Date(Date.now() + 30000).toISOString() };
 const expired = await runChild(command, { ...lease, credential_expires_at: new Date(0).toISOString() }, { source: env });
 assert.deepEqual(expired, { code: 143, signal: 'SIGTERM', credentialExpired: true });
 const result = await runChild(command, lease, { source: env, output: { write: chunk => { stdout += chunk; } }, errors: { write: chunk => { stderr += chunk; } } });
 assert.equal(result.code, 0, stderr);
 const first = { ...env }, second = { ...env }, same = { ...env, RER_JOBS_DIR: join(root, 'another-home', 'jobs') };
 await scopeCheckoutJobs(args, first);
 await scopeCheckoutJobs(['preview', '--cwd', sibling], second);
 await scopeCheckoutJobs(['setup', '--cwd', alias], same);
 assert.deepEqual(JSON.parse(stdout), { args, cwd: process.cwd(), dir: first.RER_JOBS_DIR, cache, registry: env.npm_config_registry });
 assert.equal(first.RER_JOBS_DIR, same.RER_JOBS_DIR);
 assert.notEqual(first.RER_JOBS_DIR, second.RER_JOBS_DIR);
 assert.equal(first.RER_JOBS_POLL_MS, '20');
 assert.equal(first.RER_JOBS_SLOTS, '1');
 const live = { ...env };
 await scopeCheckoutJobs(['deploy', '--cwd', checkout], live);
 await scopeCheckoutJobs(['deploy', '--dry-run', '--demo', '--cwd', checkout], live);
 assert.deepEqual(live, env);
 const limited = await createQueue({ env: second, sampler: async () => ({ load: 2e6, availableMemoryBytes: 1000 }) });
 try {
  const denied = await limited.run([process.execPath, '-e', ''], { cwd: sibling, maxWait: 0 });
  assert.deepEqual(denied.reasonCodes, ['load']);
 } finally { await limited.close(); }

 // Hold one real slot while a sibling completes and another invocation of
 // the original checkout reaches its admission deadline.
 const queue = await createQueue({ env: first }), other = await createQueue({ env: second });
 let admitted;
 const started = new Promise(resolve => { admitted = resolve; });
 const controller = new AbortController();
 const holding = queue.run([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { cwd: checkout, signal: controller.signal, onStarted: admitted });
 try {
  await Promise.race([started, holding.then(result => { throw Error('holder exited ' + result.code); })]);
  const probe = [process.execPath, '-e', ''];
  const [busy, free] = await Promise.all([queue.run(probe, { cwd: alias, maxWait: 0 }), other.run(probe, { cwd: sibling, maxWait: 1 })]);
  assert.equal(busy.timedOut, true);
  assert.equal(free.code, 0);
 } finally {
  controller.abort();
  try { await holding; } finally { await Promise.all([queue.close(), other.close()]); }
 }
}
