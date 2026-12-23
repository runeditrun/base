import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { keepSessionsAwake } from '../../global/join/awake.mjs';
import { installService, removeService, serviceStatus } from '../business/service.mjs';

// Claude Code reads its macOS keychain sign-in by the login name, so the check
// and the helper's saved environment need it. A refusal never repeats the account.
async function signInChecks(root) {
 const bin = join(root, 'agent-bin'), runtime = new URL('../../global/join/runtime.mjs', import.meta.url).href;
 await mkdir(bin);
 await writeFile(join(bin, 'claude'), `#!/bin/sh\nif [ "$USER" = key-payer ]; then echo '{ "loggedIn": true, "authMethod": "api_key", "key": "sk-part" }'; exit 0; fi\nif [ "$USER" = keychain-owner ]; then echo '{ "authMethod": "claude.ai" }'; exit 0; fi\necho '{ "loggedIn": false, "email": "owner@example.test" }'\nexit 1\n`, { mode: 0o755 });
 const script = `const { signedInAgent } = await import(${JSON.stringify(runtime)}); try { console.log((await signedInAgent('claude')).env.LOGNAME); } catch (error) { console.log(error.message); }`;
 const check = USER => spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { HOME: root, PATH: `${bin}:/usr/bin:/bin`, USER } }).stdout;
 assert.equal(check('keychain-owner'), 'keychain-owner\n');
 const refused = check('someone-else');
 assert.match(refused, /not signed in/);
 assert.doesNotMatch(refused, /owner@example/);
 // A key pays for every session of the helper: the owner reads it once, without the key, and goes on.
 const paying = check('key-payer');
 assert.match(paying, /billed to that key[^\n]*\nkey-payer\n$/);
 assert.doesNotMatch(paying, /sk-part/);
}

// The awake choice follows each agent session's own process, as chosen when that session starts.
async function awakeChecks(root) {
 const folder = join(root, 'awake'), log = join(folder, 'log'), caffeinate = join(folder, 'caffeinate'), session = join(folder, 'run-pass.sh');
 await mkdir(folder);
 await writeFile(caffeinate, `#!/bin/sh\necho "$@" >> '${log}'\n`, { mode: 0o755 });
 // The session lasts until caffeinate has started, or for the given tenths of a second.
 await writeFile(session, `i=0; while [ $i -lt $1 ] && [ ! -s '${log}' ]; do sleep 0.1; i=$((i+1)); done\n`);
 keepSessionsAwake(join(folder, 'starter.json'), caffeinate);
 const pids = [];
 for (const [awakeConsent, tenths] of [[false, '10'], [true, '300']]) {
  await writeFile(join(folder, 'state.json'), JSON.stringify({ awakeConsent }));
  const child = spawn('/bin/sh', [session, tenths]);
  pids.push(child.pid);
  await once(child, 'exit');
 }
 assert.equal(await readFile(log, 'utf8'), `-i -w ${pids[1]}\n`);
}

// Exercise both unit formats without registering a job on the test host.
export async function desktopReturnChecks(root) {
 await signInChecks(root);
 await awakeChecks(root);
 for (const platform of ['darwin', 'linux']) {
  const home = join(root, platform), calls = [];
  const service = { home, platform, joinId: 'a'.repeat(24), consent: true, harnessRevision: 'b'.repeat(40),
   run: async (_, args) => { calls.push(args); return { code: args[0] === 'print' ? 113 : 0 }; } };
  // The owner reads the manager's own reason and code; the same command then finishes the install.
  await assert.rejects(installService({ ...service, run: async (_, args) => args[0] === 'print' ? { code: 113 } : { code: 5, stderr: 'Refused: 5: Input/output error\n' } }), /exit 5: Refused: 5: Input\/output error/);
  const { path } = await installService(service);
  const unit = await readFile(path, 'utf8');
  await removeService({ ...service, ...(platform === 'darwin' ? { stop: false } : { keepReceipt: true }) });
  assert.equal((await serviceStatus(service)).installed, false);
  const restore = { ...service, restore: true };
  calls.length = 0;
  await assert.rejects(installService({ ...restore, consent: false }), /explicit consent/);
  await assert.rejects(installService({ ...restore, harnessRevision: 'c'.repeat(40) }), /does not match its receipt/);
  await assert.rejects(stat(path), { code: 'ENOENT' });
  assert.equal(calls.length, 0);
  await installService(restore);
  assert.equal(await readFile(path, 'utf8'), unit);
  assert.ok(calls.some(args => args.includes(platform === 'darwin' ? 'bootstrap' : 'enable')));
  await removeService(service);
  await assert.rejects(installService(restore), /does not match its receipt/);
 }
}
