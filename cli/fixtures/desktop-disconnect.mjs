import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileCredentialStore } from '../business/credential-file.mjs';
import { joinServiceId } from '../business/join-state.mjs';
import { installService } from '../business/service.mjs';
import { deviceCredentialHandle } from '../business/state.mjs';
import { platform, rerBusiness } from './business-platform.mjs';

// Disabling and unlinking a unit does not end it. Even is-active exits 3
// during deactivation. The fake manager advances only on a scoped show.
const manager = `#!/bin/sh
echo "$*" >> calls
for last do :; done
[ "$1" = --user ] || exit 6
[ "$last" = "$UNIT" ] || [ "$2" = daemon-reload ] || exit 6
case "$2" in
 disable|daemon-reload) ;;
 --no-block)
  [ "$3" = stop ] && [ ! -f ".config/systemd/user/$UNIT" ] &&
   [ -s business/service.json ] && [ -s business/state.json ] || exit 6
  echo "$UNIT" >> stops
  if [ "$MODE" = gone ]; then exit 5; fi ;;
 is-active) exit 3 ;;
 show)
  echo probe >> queries
  case "$MODE" in
   unavailable) echo 'manager unavailable' >&2; exit 1 ;;
   malformed) echo LoadState=not-found; exit 0 ;;
   gone) echo LoadState=not-found; echo ActiveState=inactive; exit 4 ;;
   immediate) active=inactive ;;
   delayed)
    if [ -f second ]; then active=inactive
    elif [ -f first ]; then active=deactivating; : > second
    else active=active; : > first; fi ;;
   stopping) active=deactivating ;;
   *) active=active ;;
  esac
  echo LoadState=not-found
  echo ActiveState="$active" ;;
 *) exit 6 ;;
esac
`;

// Interrupt the actual foreground process during its wait. The next
// invocation has no in-memory pairing or lock owner to rely on.
async function interrupt(cwd, env) {
 const child = spawn(process.execPath, ['--', join(import.meta.dirname, '../../global/rer.mjs'), 'business', 'disconnect'], { cwd, env, stdio: 'ignore' });
 const done = once(child, 'exit');
 try {
  for (let i = 0; i < 100; i++) {
   if ((await readdir(cwd)).includes('queries')) break;
   await pause(50);
  }
  assert.ok((await readdir(cwd)).includes('queries'));
 } finally {
  child.kill('SIGKILL');
  assert.deepEqual(await done, [null, 'SIGKILL']);
 }
}

export async function desktopDisconnectChecks(t, root) {
 const responses = new Map();
 const { origin, credential, seen } = await platform(t, { responses });
 for (const mode of ['delayed', 'immediate', 'stopping', 'unavailable', 'self', 'local', 'interrupt']) {
  const home = join(root, mode), stateDir = join(home, 'business');
  const joined = ['delayed', 'unavailable', 'self', 'interrupt'].includes(mode);
  const businessId = 'biz_1', executorId = 'exe_1', joinId = joinServiceId(origin, joined ? businessId : executorId);
  const identity = joined ? 'joinService' : 'desktopService';
  const state = { version: 1, credentialVersion: 2, origin, businessId, executorId, [identity]: joinId };
  await mkdir(home);
  const { path } = await installService({ home, stateDir, platform: 'linux', consent: true, joinId, run: async () => ({ code: 0 }) });
  const other = 'rer-business-' + 'b'.repeat(24) + '.service', unrelated = join(home, '.config/systemd/user', other);
  await writeFile(unrelated, 'another computer');
  const record = join(stateDir, 'state.json'), receipt = join(stateDir, 'service.json'), credentials = join(stateDir, 'credentials');
  await writeFile(record, JSON.stringify(state), { mode: 0o600 });
  const store = fileCredentialStore(credentials), handle = deviceCredentialHandle(state);
  if (mode !== 'local') await store.set(handle, mode === 'self' ? 'synthetic-rejected-device' : credential);
  const read = path => readFile(path, 'utf8');
  const original = await read(receipt);
  await writeFile(join(home, 'systemctl'), manager, { mode: 0o700 });
  const unit = 'rer-business-' + joinId + '.service';
  const env = { HOME: home, PATH: home, RER_BUSINESS_STATE_DIR: stateDir, RER_BUSINESS_CREDENTIAL_DIR: credentials, UNIT: unit };
  if (process.platform !== 'linux') env.NODE_OPTIONS = '--import=data:text/javascript,' + encodeURIComponent("Object.defineProperty(process,'platform',{value:'linux'})");
  const run = (args, MODE = mode) => rerBusiness(args, { cwd: home, env: { ...env, MODE } });
  const calls = () => read(join(home, 'calls'));
  const absent = file => assert.rejects(read(file), { code: 'ENOENT' });

  if (mode === 'delayed') {
   // Neither an unsupported revoke nor an uncertain one authorizes cleanup.
   for (const status of [403, 503]) {
    responses.set('revoke', status);
    const refused = await run(['disconnect']);
    assert.equal(refused.code, status === 403 ? 0 : 1);
    assert.match(refused.stdout + refused.stderr, status === 403 ? /still connected/ : /did not confirm revocation/);
    assert.ok(await store.get(handle));
    assert.deepEqual(JSON.parse(await read(record)), state);
    assert.equal(await read(receipt), original);
    assert.ok(await read(path));
    await absent(join(home, 'calls'));
   }
   responses.delete('revoke');
  }

  const before = seen.length;
  let result;
  if (mode === 'interrupt') await interrupt(home, env);
  else result = await run([mode === 'self' ? 'next' : 'disconnect'], mode === 'local' ? 'malformed' : mode);
  await absent(path);
  assert.equal(await read(join(home, 'stops')), unit + '\n');
  assert.equal(seen.length - before, mode === 'local' ? 0 : 1);
  const after = seen.length;
  if (mode === 'delayed' || mode === 'immediate') {
   assert.equal(result.code, 0, result.stderr);
   assert.match(result.stdout, /Business disconnected/);
   assert.equal(await read(join(home, 'queries')), 'probe\n'.repeat(mode === 'delayed' ? 3 : 1));
  } else {
   if (result) {
    assert.equal(result.code, 1);
    assert.doesNotMatch(result.stdout + result.stderr, /Business disconnected|disconnected here|service.*removed/);
    if (mode === 'self') {
     assert.match(result.stderr, /revoked or expired/);
     assert.doesNotMatch(await calls(), / show /, 'a helper cannot wait for its own exit');
    } else {
     assert.match(result.stderr, /may still be running/);
     assert.match(result.stderr, /business disconnect/);
    }
   }
   const saved = JSON.parse(await read(record));
   if (mode === 'stopping') assert.match(result.stderr, /stopped within 5 seconds/);
   assert.equal(saved[identity], joinId);
   assert.deepEqual(saved.revoked.leftovers, ['service']);
   assert.equal(await read(receipt), original);
   assert.deepEqual(await readdir(credentials), []);
   if (mode === 'unavailable') {
    const failed = await run(['status']);
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /manager unavailable/);
    assert.match(failed.stderr, /revoked on the server/);
    assert.doesNotMatch(failed.stdout, /not installed|disconnected/);
   }
   const live = await run(['status'], 'active');
   assert.equal(live.code, 0, live.stderr);
   assert.match(live.stdout, /still running/);
   assert.match(live.stdout, /Service: running/);
   assert.doesNotMatch(live.stdout, /still installed|disconnected here/);
   const pending = await run(['status', '--json'], 'stopping');
   assert.equal(pending.code, 0, pending.stderr);
   const view = JSON.parse(pending.stdout);
   assert.equal(view.paired, false);
   assert.equal(view.revoked, mode === 'local' ? undefined : true);
   assert.equal(view.service, 'pending');
   if (mode === 'interrupt') {
    // An unrelated replacement at the original path is never ours to stop.
    await writeFile(path, 'owner replacement');
    const previous = await calls();
    const blocked = await run(['disconnect'], 'gone');
    assert.equal(blocked.code, 1);
    assert.match(blocked.stderr, /changed outside rer/);
    assert.equal(await read(path), 'owner replacement');
    assert.equal(await calls(), previous);
    assert.equal(await read(receipt), original);
    await unlink(path);
   }
   const done = await run(['disconnect'], 'gone');
   assert.equal(done.code, 0, done.stderr);
   assert.match(done.stdout, mode === 'local' ? /Nothing was revoked/ : /already revoked/);
  }
  await absent(record);
  await absent(receipt);
  assert.equal(JSON.parse((await run(['status', '--json'])).stdout).service, 'not_installed');
  assert.equal(seen.length, after, 'local retry must not repeat revocation');
  assert.equal(await read(unrelated), 'another computer');
  assert.ok(!(await calls()).includes(other));
 }
}
