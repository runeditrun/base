import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { keepSessionsAwake } from '../../global/join/awake.mjs';
import { installService, removeService, resumeService, serviceStatus, stopService } from '../business/service.mjs';
import { rerBusiness } from './business-platform.mjs';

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

// The owner disconnected this computer in the Business. Its helper noted its own service as left here and then ended;
// status names only what is really left.
async function disconnectedChecks(root) {
 const home = join(root, 'disconnected'), stateDir = join(home, '.rer', 'business'), joinId = 'd'.repeat(24);
 const service = { home, joinId, platform: 'linux', consent: true, run: async () => ({ code: 0 }) };
 await installService(service);
 await writeFile(join(stateDir, 'state.json'), JSON.stringify({ version: 1, origin: 'https://business.test', businessId: 'biz_1', executorId: 'exe_1', desktopService: joinId, revoked: { leftovers: ['service'] } }), { mode: 0o600 });
 await writeFile(join(home, 'systemctl'), `#!/bin/sh
if [ "$2" = show ]; then
 if [ -f "$HOME/.config/systemd/user/$5" ]; then echo LoadState=loaded; echo ActiveState=inactive; exit 0; fi
 echo LoadState=not-found; echo ActiveState=inactive; exit 4
fi
exit 3
`, { mode: 0o700 });
 const env = { HOME: home, PATH: home };
 if (process.platform !== 'linux') env.NODE_OPTIONS = '--import=data:text/javascript,' + encodeURIComponent("Object.defineProperty(process,'platform',{value:'linux'})");
 const status = async () => (await rerBusiness(['status'], { cwd: home, env })).stdout;
 assert.match(await status(), /revoked on the server; the background service is still installed/);
 await removeService({ ...service, stop: false });
 assert.match(await status(), /^Business: revoked on the server\. Finish with .*disconnect\nService: not installed\./);
}

// A helper inside the job can request bootout and exit. A separate
// disconnect must see the job disappear, even after its plist is gone.
async function launchdExitChecks(home) {
 const joinId = 'c'.repeat(24), target = `gui/${process.getuid()}/com.runeditrun.business.${joinId}`;
 const service = { home, joinId, platform: 'darwin', consent: true, run: async (_, args) => ({ code: args[0] === 'print' ? 113 : 0 }) };
 await installService(service);
 // A local Stop keeps the plist. A known idle job can be resumed, but an
 // unreadable or transitional job must never be reported as stopped.
 const status = result => serviceStatus({ ...service, checkExit: true, run: async (_, args) => {
  assert.deepEqual(args, ['print', target]);
  return result;
 } });
 assert.deepEqual(await status({ code: 0, stdout: 'state = running' }), { installed: true, running: true });
 await assert.rejects(status({ code: 0, stdout: 'state = stopping' }), /could not confirm/i);
 await assert.rejects(status({ code: 5 }), /check the status/);
 for (const result of [{ code: 0, stdout: 'state = waiting' }, { code: 113 }]) {
  assert.deepEqual(await status(result), { installed: true, running: false });
 }
 await removeService({ ...service, stop: false });
 const calls = [];
 let known = true;
 service.run = async (_, args) => {
  calls.push(args);
  assert.equal(args[1], target);
  if (args[0] === 'bootout') return { code: 0 };
  if (!known) return { code: 113 };
  if (calls.length === 3) known = false;
  return { code: 0, stdout: 'state = waiting' };
 };
 await stopService({ ...service, waitForExit: false });
 assert.deepEqual(calls.map(args => args[0]), ['print', 'bootout']);
 assert.equal((await serviceStatus({ ...service, checkExit: true })).pending, true);
 calls.length = 0;
 known = true;
 await stopService({ ...service, waitForExit: true });
 assert.deepEqual(calls.map(args => args[0]), ['print', 'bootout', 'print', 'print']);
 await assert.rejects(stopService({ ...service, waitForExit: true, run: async () => ({ code: 5 }) }), /check the status/);
}

// Exercise both unit formats without registering a job on the test host.
export async function desktopReturnChecks(root) {
 await signInChecks(root);
 await awakeChecks(root);
 await disconnectedChecks(root);
 await launchdExitChecks(join(root, 'launchd-exit'));
 for (const platform of ['darwin', 'linux']) {
  const home = join(root, platform), calls = [];
  // launchd still knows the service for a moment after bootout has answered.
  let known = 0;
  const service = { home, platform, joinId: 'a'.repeat(24), consent: true, harnessRevision: 'b'.repeat(40),
   run: async (_, args) => {
    calls.push(args);
    if (args[0] === 'print') return { code: known > 0 && known-- ? 0 : 113 };
    if (args[0] === 'bootstrap') { assert.equal(known, 0, 'started before the old one had ended'); known = 3; }
    return { code: 0 };
   } };
  // The owner reads the manager's own reason and code; the same command then finishes the install.
  await assert.rejects(installService({ ...service, run: async (_, args) => args[0] === 'print' ? { code: 113 } : { code: 5, stderr: 'Refused: 5: Input/output error\n' } }), /exit 5: Refused: 5: Input\/output error/);
  const { path } = await installService(service);
  // A failed status check or an unreadable launchd job is never a stopped service.
  for (const result of [{ code: -1 }, { code: 5 }, ...(platform === 'darwin' ? [{ code: 0, stdout: 'unknown' }] : [])]) {
   const probes = [];
   await assert.rejects(resumeService({ ...service, run: async (_, args) => { probes.push(args); return result; } }), /check the status|confirm/);
   assert.equal(probes.length, 1);
   assert.ok(probes[0].includes(platform === 'darwin' ? 'print' : 'is-active'));
  }
  // An update takes the old service away and starts the new release's.
  const update = { ...service, harnessRevision: 'c'.repeat(40) };
  await assert.rejects(installService(update), /Remove the existing Business service/);
  await removeService({ ...service, keepReceipt: true });
  assert.equal((await serviceStatus(service)).installed, false);
  calls.length = 0;
  await assert.rejects(installService({ ...update, consent: false }), /explicit consent/);
  await assert.rejects(stat(path), { code: 'ENOENT' });
  assert.equal(calls.length, 0);
  await installService(update);
  assert.match(await readFile(path, 'utf8'), /c{40}/);
  assert.ok(calls.some(args => args.includes(platform === 'darwin' ? 'bootstrap' : 'enable')));
  await removeService(service);
 }
}
