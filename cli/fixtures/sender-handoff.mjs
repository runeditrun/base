import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmod, link, lstat, mkdir, readFile, rename, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readDeployEnvFile } from '../../modules/deploy-kit/env-file.mjs';

const call = ['call', 'mail.sender', '--tool', 'Example', '--address', 'https://example.test'];
const preserved = '# Keep this setting\r\nOWNER_EMAIL="owner@example.test"\r\n';

export function senderHandoff(root, reader = readDeployEnvFile, record = () => {}) {
 const file = join(root, 'sender.env');
 const key = randomBytes(32).toString('base64url');
 const settings = { MAIL_PROVIDER: 'rer', MAIL_FROM: 'Example <relay@example.test>', MAIL_RELAY_URL: 'https://example.test/mail', TEXT_RELAY_URL: 'https://example.test/text' };
 const payload = { settings, secret: { MAIL_API_KEY: key }, instruction: key };
 const success = { result: { structuredContent: payload, content: [{ type: 'text', text: key }] } };
 let requests = 0, reply = () => success;
 async function answer(args) {
  requests++;
  assert.deepEqual(args, { tool: 'Example', address: 'https://example.test' });
  return reply();
 }
 async function check(run) {
  const attempt = async (name, args, count, ok, options) => {
   const before = requests;
   const result = await run(args, options);
   const stdout = result.stdout.includes(key), stderr = result.stderr.includes(key);
   record({ name, exit: result.code, requests: requests - before, marker_stdout: stdout, marker_stderr: stderr });
   assert.equal(requests - before, count, name);
   assert.equal(result.code === 0, ok, name);
   assert.ok(!stdout && !stderr, name);
   if (args.includes('--json')) assert.ok(JSON.parse(result.stdout).status);
   return result;
  };
  for (const mode of [[], ['--json']]) await attempt('bare ' + (mode[0] ?? 'plain'), [...call, ...mode], 0, false);
  const bridged = await attempt('stdio MCP', ['mcp'], 0, true, { input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'mail.sender', arguments: {} } }) + '\n' });
  assert.ok(JSON.parse(bridged.stdout).error);
  const save = [...call, '--env-file', file];
  for (const mode of [[], ['--json']]) {
   if (mode.length) await writeFile(file, preserved + 'MAIL_API_KEY=previous\r\n');
   const installed = await attempt('install ' + (mode[0] ?? 'plain'), [...save, ...mode], 1, true);
   if (mode.length) assert.deepEqual(JSON.parse(installed.stdout).set_secret.split(',').sort(), [...Object.keys(settings), 'MAIL_API_KEY'].sort());
   const values = await reader(root, 'sender.env');
   const privateMode = (await stat(file)).mode & 0o777;
   const kept = !mode.length || (await readFile(file, 'utf8')).includes(preserved) && values.OWNER_EMAIL === 'owner@example.test';
   const matches = values.MAIL_API_KEY === key && Object.entries(settings).every(([name, value]) => values[name] === value);
   record({ mode: privateMode.toString(8), preserved: kept, deploy_readback: matches });
   assert.equal(privateMode, 0o600);
   assert.ok(kept && matches);
  }
  const saved = await readFile(file);
  const unchanged = async () => assert.ok((await readFile(file)).equals(saved), 'existing env changed');
  for (const [name, response] of [
   ['refusal', { result: { isError: true, structuredContent: { message: key, secret: payload.secret } } }],
   ['RPC error', { error: { code: -32000, message: key } }],
   ['expired bearer', { http: 401, body: { error: key } }],
   ['HTTP error', { http: 400, body: { requestId: key, error: key } }],
   ['invalid answer', { result: { structuredContent: { settings, secret: { OTHER_KEY: key } } } }],
   ['key in public setting', { result: { structuredContent: { ...payload, settings: { ...settings, MAIL_FROM: key } } } }],
   ['injected setting', { result: { structuredContent: { ...payload, settings: { ...settings, MAIL_FROM: 'bad\nEXTRA=' + key } } } }],
  ]) {
   reply = () => response;
   for (const mode of [[], ['--json']]) {
    await attempt(name + ' ' + (mode[0] ?? 'plain'), [...save, ...mode], 1, false);
    await unchanged();
   }
  }
  await chmod(file, 0o644);
  await attempt('shared permissions', save, 0, false);
  await chmod(file, 0o600);
  const alias = join(root, 'alias.env');
  await link(file, alias);
  await attempt('hardlink', save, 0, false);
  await unlink(alias);
  await symlink(file, alias);
  await attempt('symlink', [...call, '--env-file', alias], 0, false);
  await unchanged();
  await unlink(alias);
  await writeFile(alias, 'bad line\n', { mode: 0o600 });
  await attempt('invalid existing file', [...call, '--env-file', alias], 0, false);
  const shared = join(root, 'shared');
  await mkdir(shared);
  await chmod(shared, 0o777);
  await attempt('shared parent', [...call, '--env-file', join(shared, 'new')], 0, false);
  const held = Promise.withResolvers(), release = Promise.withResolvers();
  reply = async () => { held.resolve(); await release.promise; return success; };
  const first = run(save);
  await Promise.race([held.promise, first.then(() => { throw Error('Concurrent writer did not reach Business.'); })]);
  try { await attempt('competing writer', save, 0, false); }
  finally { release.resolve(); }
  const finished = await first;
  assert.ok(finished.code === 0 && !finished.stdout.includes(key) && !finished.stderr.includes(key));
  reply = async () => {
   await rename(file, join(root, 'original.env'));
   await writeFile(file, 'CONCURRENT=keep\n', { mode: 0o600 });
   return success;
  };
  await attempt('changed after request', [...save, '--json'], 1, false);
  assert.ok((await readFile(join(root, 'original.env'))).equals(saved));
  assert.ok((await readFile(file, 'utf8')) === 'CONCURRENT=keep\n');
  const fresh = join(root, 'uncreated.env');
  reply = () => ({ result: { isError: true, structuredContent: { message: key } } });
  await attempt('refusal at absent file', [...call, '--env-file', fresh], 1, false);
  await assert.rejects(lstat(fresh), { code: 'ENOENT' });
 }
 async function original(run) {
  for (const mode of [[], ['--json']]) {
   const before = requests, result = await run([...call, ...mode]);
   const stdout = result.stdout.includes(key), stderr = result.stderr.includes(key);
   record({ name: 'original ' + (mode[0] ?? 'plain'), exit: result.code, requests: requests - before, marker_stdout: stdout, marker_stderr: stderr });
   assert.ok(result.code === 0 && stdout && !stderr && requests - before === 1);
  }
 }
 return { check, answer, original };
}
