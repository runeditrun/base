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
 is-active)
  read unit < "$HOME/running" && [ "$unit" = "$4" ] || exit 3
  if [ "$START" = ends ]; then : > "$HOME/running"; fi ;;
 daemon-reload) ;;
 disable|--no-block) : > "$HOME/running" ;;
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
 const run = (command, START) => rerBusiness(command, { entry: join(pkg, 'global/rer.mjs'), cwd, env: { ...env, START } });
 const connect = start => run(args, start);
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
 const units = join(home, '.config/systemd/user');
 assert.deepEqual(await readdir(units), [unit]);
 const stopped = await connect('stopped');
 assert.equal(stopped.code, 1, stopped.stderr);
 assert.doesNotMatch(stopped.stdout, /works tasks|checks Business|updated and started|helper is running/);
 assert.match(stopped.stderr, /installed.*running.*same .*command/i);
 assert.notEqual((await state()).applied?.installService, true);
 assert.match((await run(['status'])).stdout, /Service: installed, stopped/);

 // A fresh process runs the same command. A later return needs no second start.
 for (let visit = 0; visit < 2; visit++) {
  const result = await connect('running');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /desktop helper is running/);
  assert.equal((await read(join(home, 'running'))).trim(), unit);
 }
 const log = await calls();
 assert.equal(log.match(/ enable /g).length, 3);
 assert.equal(log.match(/^started$/gm).length, 1);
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
  // A previous version could leave applied=true even with a stopped unit.
  await writeFile(join(home, 'running'), '');
  const repaired = await connect('running');
  assert.equal(repaired.code, 0, repaired.stderr);
  assert.match(repaired.stdout, /desktop helper is running/);
  assert.equal((await calls()).match(/^started$/gm).length, 2);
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
 const saved = await state();
 assert.equal(saved.executorId, paired.executorId);
 assert.equal(saved.desktopService, paired.desktopService);
 assert.equal(saved.workingFolder, cwd);
 assert.equal(saved.awakeConsent, true);
 assert.equal(await read(work), 'unfinished work');
 assert.equal(seen.filter(request => request.url.endsWith('/device-pairings')).length, 1);
 assert.equal(polls(), 1);
}
