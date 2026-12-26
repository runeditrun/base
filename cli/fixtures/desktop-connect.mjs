import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildPackage } from '../../scripts/rer-package.mjs';
import { platform, rerBusiness } from './business-platform.mjs';

// No host service, agent or remote repository. Git supplies a one-file tree
// at the requested revision. The package still verifies it and owns its unit.
async function desktopTools(bin) {
 await mkdir(bin);
 const tool = (name, body) => writeFile(join(bin, name), '#!/bin/sh\n' + body, { mode: 0o700 });
 await tool('codex', '[ "$*" = "login status" ]\n');
 await tool('python3', 'echo "Python 3.12"\n');
 const empty = createHash('sha1').update('blob 0\0').digest('hex');
 await tool('git', `
for last do :; done
case " $* " in
 *" init "*) /bin/mkdir .git ;;
 *" fetch "*) echo "$last" > .git/revision ;;
 *" checkout "*) /bin/mkdir starter && : > starter/main.mjs ;;
 *" rev-parse "*) read revision < .git/revision && echo "$revision" ;;
 *" ls-tree "*) printf '100644 blob ${empty}\\tstarter/main.mjs\\000' ;;
 *) exit 1 ;;
esac
`);
 await tool('systemctl', `
echo "$*" >> "$HOME/calls"
case "$2" in
 show)
  if [ "$START" = unknown ]; then echo "manager unavailable" >&2; exit 1; fi
  if [ ! -f "$HOME/.config/systemd/user/$5" ]; then
   echo LoadState=not-found
   if [ "$START" = deactivating ]; then echo ActiveState=deactivating; else echo ActiveState=inactive; fi
   exit 4
  fi
  echo LoadState=loaded
  case "$START" in
   malformed) exit 0 ;;
   deactivating|activating|failed) echo ActiveState="$START" ;;
   *) if [ -s "$HOME/running" ] && read unit < "$HOME/running" && [ "$unit" = "$5" ]; then
       echo ActiveState=active
      else echo ActiveState=inactive; fi ;;
  esac ;;
 is-active)
  if [ "$START" = missed ] && [ -s "$HOME/running" ]; then exit 3; fi
  if [ "$START" = unknown ] || { [ "$START" = lost ] && [ -s "$HOME/running" ]; }; then
   echo "manager unavailable" >&2
   exit 1
  fi
  read unit < "$HOME/running" && [ "$unit" = "$4" ] || exit 3
  if [ "$START" = ends ]; then : > "$HOME/running"; fi ;;
 daemon-reload) ;;
 stop)
  read current < "$HOME/running" && [ "$current" = "$3" ] || exit 6
  : > "$HOME/running" ;;
 disable|--no-block)
  if [ -s "$HOME/running" ]; then read current < "$HOME/running" && [ "$current" = "$4" ] || exit 6; fi
  : > "$HOME/running" ;;
 enable)
  [ -f "$HOME/.config/systemd/user/$4" ] || exit 6
  case "$START" in
   refused) exit 5 ;;
   stopped) exit 0 ;;
  esac
  echo "$4" > "$HOME/running"
  echo started >> "$HOME/calls" ;;
 *) exit 1 ;;
esac
`);
}

export async function desktopConnectChecks(t, root) {
 const archive = await buildPackage(resolve(import.meta.dirname, '../..'), root);
 execFileSync('tar', ['-xzf', archive, '-C', root]);
 for (const desktop of [false, true]) {
  const folder = join(root, desktop ? 'explicit' : 'plain');
  await mkdir(folder);
  await returnToDesktop(t, folder, join(root, 'package'), desktop);
 }
}

async function returnToDesktop(t, root, pkg, desktop) {
 const home = join(root, 'home'), cwd = join(root, 'company'), bin = join(home, 'bin');
 await mkdir(home);
 await mkdir(cwd);
 await desktopTools(bin);
 const self = { state: 'active', desktop_management: true, device: { agent_kind: { value: 'codex' } },
  optIns: { installService: true, awakeConsent: true, installPermissions: false } };
 const { origin, seen, polls } = await platform(t, { responses: new Map([['self', self]]) });
 const args = ['connect', '--business', 'biz_1', '--origin', origin, '--agent', 'codex'];
 if (desktop) args.push('--mode', 'desktop');
 const env = { HOME: home, PATH: bin, RER_HOME: join(cwd, '.rer-home') };
 // Always use the fake Linux manager, including when testing on a Mac.
 if (process.platform !== 'linux') env.NODE_OPTIONS = '--import=data:text/javascript,' + encodeURIComponent("Object.defineProperty(process,'platform',{value:'linux'})");
 const packaged = join(pkg, 'global/rer.mjs'), portable = resolve(import.meta.dirname, '../../default-seed/scripts/rer.mjs');
 const run = (command, START, entry = packaged) => rerBusiness(command, { entry, cwd, env: { ...env, START } });
 const connect = start => run(args, start);
 const recover = ['connect', '--mode', 'desktop'];
 const retry = start => run(desktop ? args : [...args, '--mode', 'desktop'], start);
 const directory = join(env.RER_HOME, 'business');
 const read = path => readFile(path, 'utf8');
 const state = async () => JSON.parse(await read(join(directory, 'state.json')));
 const calls = () => read(join(home, 'calls'));
 const work = join(cwd, 'notes');
 await writeFile(work, 'unfinished work');

 // Manager refusal leaves the approved pairing, starter, receipt and unit.
 const interrupted = await connect('refused');
 assert.equal(interrupted.code, 1, interrupted.stderr);
 assert.match(interrupted.stderr, /exit 5/);
 const paired = await state();
 const unit = 'rer-business-' + paired.desktopService + '.service';
 const show = `--user show --property=LoadState --property=ActiveState ${unit}\n`;
 const units = join(home, '.config/systemd/user');
 assert.deepEqual(await readdir(units), [unit]);
 const running = join(home, 'running');
 const files = [join(directory, 'starter.json'), join(directory, 'service.json'), join(units, unit)];
 const snapshot = () => Promise.all(files.map(read));
 async function localStop() {
  assert.equal((await read(running)).trim(), unit);
  const before = await calls();
  execFileSync(join(bin, 'systemctl'), ['--user', 'stop', unit], { cwd, env });
  assert.equal((await calls()).slice(before.length), `--user stop ${unit}\n`);
  assert.equal(await read(running), '');
 }
 // After Stop, is-active already exits 3. Only show distinguishes the
 // manager still ending the helper from one that has finished.
 async function checkStatus(entry, phase, expected, words) {
  const before = await calls(), requests = seen.length;
  const plain = await run(['status'], phase, entry);
  const json = await run(['status', '--json'], phase, entry);
  for (const result of [plain, json]) {
   assert.equal(result.code, expected ? 0 : 1, result.stderr);
   if (!expected) {
    assert.equal(result.stdout, '');
    assert.match(result.stderr, words);
   }
  }
  if (expected) {
   assert.ok(plain.stdout.startsWith(`Business: paired.\nService: ${words}.\n`), plain.stdout);
   const view = JSON.parse(json.stdout);
   assert.equal(view.paired, true);
   assert.equal(view.revoked, undefined);
   assert.equal(view.service, expected);
  }
  assert.equal((await calls()).slice(before.length), show.repeat(2));
  assert.equal(seen.length, requests);
 }
 async function checkReturn(entry, phase, words, command = ['connect']) {
  const before = await calls(), saved = await state(), requests = seen.length;
  const result = await run(command, phase, entry);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, words);
  assert.match(result.stdout, /This computer is connected to Business/);
  assert.doesNotMatch(result.stdout, /helper is running|works tasks|check Business|helper is installed|stopped/);
  if (phase !== 'deactivating') assert.doesNotMatch(result.stdout, /stopping|stop pending/);
  if (phase === 'failed') assert.doesNotMatch(result.stdout, /pending/);
  else assert.doesNotMatch(result.stdout, /--mode desktop/);
  assert.equal((await calls()).slice(before.length), show);
  assert.deepEqual(await state(), saved);
  assert.deepEqual(seen.slice(requests).map(r => [r.method, r.url]), [['GET', '/api/business/executors/self']]);
 }
 async function staysStopped(entry, applied) {
  const before = await calls(), installed = await snapshot();
  for (const command of [['connect'], args]) {
   const returned = await run(command, 'inactive', entry);
   assert.equal(returned.code, 0, returned.stderr);
   assert.match(returned.stdout, /stopped.*--mode desktop/i);
   assert.doesNotMatch(returned.stdout, /helper is running|works tasks|checks Business|helper is installed/);
   assert.equal(await read(running), '');
   assert.equal((await state()).applied?.installService, applied);
   assert.deepEqual(await snapshot(), installed);
  }
  assert.equal((await calls()).slice(before.length), show.repeat(2));
 }

 if (!desktop) {
  // The first start can take effect before any choices have been saved.
  const missed = await run(recover, 'missed', portable);
  assert.equal(missed.code, 1);
  assert.match(missed.stderr, /could not be confirmed running/);
  assert.equal((await state()).applied, undefined);
  await localStop();
  await staysStopped(packaged, undefined);
  await staysStopped(portable, undefined);
 }
 const stopped = await retry('stopped');
 assert.equal(stopped.code, 1, stopped.stderr);
 assert.doesNotMatch(stopped.stdout, /works tasks|checks Business|updated and started|helper is running/);
 assert.match(stopped.stderr, /installed.*running.*same .*command.*--mode desktop/i);
 assert.notEqual((await state()).applied?.installService, true);
 assert.match((await run(['status'])).stdout, /Service: installed, stopped/);

 if (!desktop) {
  // No boot at all looks just like a local Stop.
  await staysStopped(packaged, undefined);
  // A stopped unit from an interrupted setup is resumable only with active approval.
  self.state = 'paused';
  const before = await calls();
  for (const entry of [packaged, portable]) {
   const paused = await run(['connect'], 'running', entry);
   assert.equal(paused.code, 0, paused.stderr);
   assert.match(paused.stdout, /no active desktop helper approval/);
   const denied = await run(recover, 'running', entry);
   assert.equal(denied.code, 1);
   assert.match(denied.stderr, /no active desktop helper approval/);
   assert.doesNotMatch(paused.stdout, /helper is running|works tasks|helper is installed/);
   assert.notEqual((await state()).applied?.installService, true);
  }
  assert.doesNotMatch((await calls()).slice(before.length), /stop|disable|enable|started/);
  self.state = 'active';
 }

 // A fresh process retries explicitly. A later return needs no second start.
 for (const attempt of [retry, connect]) {
  const result = await attempt('running');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /desktop helper is running/);
  assert.equal((await read(join(home, 'running'))).trim(), unit);
 }
 const log = await calls();
 assert.equal(log.match(/ enable /g).length, desktop ? 3 : 4);
 assert.equal(log.match(/^started$/gm).length, desktop ? 1 : 2);
 assert.deepEqual(await readdir(units), [unit]);
 const ready = await state();
 assert.equal(ready.awakeConsent, true);
 assert.equal(ready.applied.installService, true);

 if (desktop) {
  // Only the test launcher moves ahead. This build isn't a published release
  // the new launcher can verify, so the earlier service must stay untouched.
  const manifest = join(pkg, 'package.json'), starter = join(directory, 'starter.json');
  const settings = await read(starter), service = await read(join(units, unit));
  await writeFile(manifest, JSON.stringify({ ...JSON.parse(await read(manifest)), version: '99.0.0' }));
  const earlier = await connect('running');
  assert.equal(earlier.code, 0, earlier.stderr);
  assert.match(earlier.stdout, /keeps running as it was; it was not updated/);
  assert.doesNotMatch(earlier.stdout, /updated and started/);
  assert.equal(await read(starter), settings);
  assert.equal(await read(join(units, unit)), service);
  assert.doesNotMatch((await calls()).slice(log.length), /stop|disable|enable/);
  // The previous helper can also exit while the update is being checked.
  const ended = await connect('ends');
  assert.equal(ended.code, 1);
  assert.doesNotMatch(ended.stdout, /keeps running|helper is running|works tasks/);
 } else {
  const installed = await snapshot();
  let starts = 2;
  for (const entry of [packaged, portable]) {
   const before = await calls();
   for (const command of [['connect'], recover]) {
    const unknown = await run(command, 'unknown', entry);
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, /manager unavailable/);
    assert.doesNotMatch(unknown.stdout, /helper is running|updated and started|works tasks/);
    assert.equal((await read(running)).trim(), unit);
   }
   assert.doesNotMatch((await calls()).slice(before.length), /stop|disable|enable|started|reload/);
   await checkStatus(entry, 'running', 'running', 'running');
   await localStop();
   const saved = await state();
   await checkStatus(entry, 'deactivating', 'pending', 'stop pending');
   await checkReturn(entry, 'deactivating', /still stopping.*business status/);
   await checkStatus(entry, 'deactivating', 'pending', 'stop pending');
   await checkReturn(entry, 'deactivating', /still stopping.*business status/, args);
   await checkStatus(entry, 'activating', 'pending', 'pending');
   await checkReturn(entry, 'activating', /pending.*business status/);
   await checkStatus(entry, 'unknown', null, /manager unavailable/);
   await checkStatus(entry, 'malformed', null, /could not confirm/i);
   const prior = await calls(), malformed = await run(['connect'], 'malformed', entry);
   assert.equal(malformed.code, 1);
   assert.match(malformed.stderr, /could not confirm/i);
   assert.doesNotMatch(malformed.stdout, /stopped|running|--mode desktop/);
   assert.equal((await calls()).slice(prior.length), show);
   await checkStatus(entry, 'failed', 'stopped', 'installed, stopped');
   await checkReturn(entry, 'failed', /failed.*--mode desktop/);
   await checkStatus(entry, 'inactive', 'stopped', 'installed, stopped');
   assert.deepEqual(await state(), saved);
   assert.deepEqual(await snapshot(), installed);
   await staysStopped(entry, true);
   assert.deepEqual(await snapshot(), installed);
   assert.match((await run(['status'])).stdout, /Service: installed, stopped/);

   const repaired = await run(recover, 'running', entry);
   assert.equal(repaired.code, 0, repaired.stderr);
   assert.match(repaired.stdout, /desktop helper is running/);
   assert.match((await run(['connect'], 'running', entry)).stdout, /desktop helper is running/);
   assert.equal((await read(running)).trim(), unit);
   assert.equal((await calls()).match(/^started$/gm).length, ++starts);
   assert.deepEqual(await snapshot(), installed);
  }
 }

 if (desktop) self.desktop_management = false;
 else self.optIns.installService = false;
 const before = await calls();
 const withdrawn = await connect('running');
 assert.equal(withdrawn.code, desktop ? 1 : 0, withdrawn.stderr);
 if (desktop) assert.match(withdrawn.stderr, /no active desktop helper approval/);
 else await assert.rejects(read(join(units, unit)), { code: 'ENOENT' });
 assert.doesNotMatch(withdrawn.stdout, /helper is running|works tasks|checks Business/);
 assert.doesNotMatch((await calls()).slice(before.length), /enable|started/);
 if (!desktop) {
  // Renewed approval starts a helper, but its confirmation fails. The last
  // applied choice is still false when the owner withdraws again.
  for (const entry of [packaged, portable]) {
   assert.equal((await state()).applied.installService, false);
   self.optIns.installService = true;
   // A receipt survives withdrawal. The old helper may still be ending
   // even though the unit file is gone and approval has returned.
   await checkReturn(entry, 'deactivating', /still stopping.*business status/);
   await assert.rejects(read(join(units, unit)), { code: 'ENOENT' });
   const lost = await connect(entry === packaged ? 'lost' : 'missed');
   assert.equal(lost.code, 1);
   assert.match(lost.stderr, /may already/);
   assert.match(lost.stderr, entry === packaged ? /manager unavailable/ : /could not be confirmed running/);
   assert.doesNotMatch(lost.stdout, /helper is running|works tasks|helper is installed/);
   assert.equal((await state()).applied.installService, false);
   assert.match((await run(['status'])).stdout, /Service: running/);
   const active = await calls();
   assert.match((await run(['connect'], 'running', entry)).stdout, /desktop helper is running/);
   assert.equal((await calls()).slice(active.length), show);
   assert.equal((await state()).applied.installService, false);
   self.optIns.installService = false;
   const previous = await calls();
   const removed = await run(['connect'], 'running', entry);
   assert.equal(removed.code, 0, removed.stderr);
   assert.match(removed.stdout, /no service installed/);
   assert.equal(await read(join(home, 'running')), '');
   await assert.rejects(read(join(units, unit)), { code: 'ENOENT' });
   assert.match((await run(['status'])).stdout, /Service: not installed/);
   assert.equal((await run(['connect'], 'running', entry)).code, 0);
   const changes = (await calls()).slice(previous.length);
   assert.equal(changes.match(/ disable --now /g).length, 1);
   assert.doesNotMatch(changes, /enable|started/);
  }

  // Reapproval after real withdrawal can leave false saved even after the
  // manager started the helper. Stop that unit before any ordinary return.
  self.optIns.installService = true;
  const lost = await connect('lost');
  assert.equal(lost.code, 1);
  assert.match(lost.stderr, /may already.*manager unavailable/);
  assert.equal((await state()).applied.installService, false);
  await localStop();
  self.optIns.awakeConsent = false;
  await staysStopped(portable, false);
  assert.equal((await state()).awakeConsent, false);
  self.optIns.awakeConsent = true;
  await staysStopped(packaged, false);
  assert.equal((await state()).awakeConsent, true);
  assert.match((await run(recover, 'running', portable)).stdout, /desktop helper is running/);
  assert.equal((await state()).applied.installService, true);
 }
 const saved = await state();
 assert.equal(saved.executorId, paired.executorId);
 assert.equal(saved.desktopService, paired.desktopService);
 assert.equal(saved.workingFolder, cwd);
 assert.equal(saved.awakeConsent, true);
 assert.equal(await read(work), 'unfinished work');
 assert.equal(seen.filter(request => request.url.endsWith('/device-pairings')).length, 1);
 assert.equal(polls(), 1);
 assert.ok(seen.every(request => /\/(?:self|device-pairings(?:\/poll)?)$/.test(request.url)));
}
