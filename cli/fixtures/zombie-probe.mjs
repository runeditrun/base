import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import promises, { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { groupLive, pidExists, processInfo } from '../../modules/job-queue/processes.mjs';
import { ownerAlive } from '../../onboarding/local/operation.mjs';
import { groupState, stopGroup } from '../../onboarding/owned-group.mjs';
import { readProcessIdentity, readProcessTable } from '../../onboarding/process-table.mjs';

async function state(pid) {
 const stat = await readFile(`/proc/${pid}/stat`, 'utf8');
 return stat.slice(stat.lastIndexOf(') ') + 2).split(' ')[0];
}

export async function assertZombieCleanup(t) {
 const fixture = fileURLToPath(new URL('./zombie-family.py', import.meta.url));
 const parent = spawn('python3', ['-IS', fixture], {stdio:['pipe', 'pipe', 'inherit']});
 const closed = once(parent, 'close');
 const lines = createInterface({input: parent.stdout});
 try {
  const [line] = await Promise.race([once(lines, 'line'), closed.then(() => { throw Error('Zombie fixture exited before reporting its group'); })]);
  const [leader, worker] = line.split(' ').map(Number);
  const identity = await readProcessIdentity(leader);
  assert.ok(await ownerAlive({ pid: leader }));
  process.kill(leader, 'SIGTERM');
  const deadline = Date.now() + 5000;
  while (await state(leader) !== 'Z' && Date.now() < deadline) await delay(10);
  assert.equal(await state(leader), 'Z');
  process.kill(leader, 0);
  assert.equal(pidExists(leader), false, 'a waitable leader has exited');
  assert.equal(await ownerAlive({ pid: leader }), false, 'a legacy PID-only lock is stale');
  assert.equal(await ownerAlive({ pid: leader, start: `linux:${identity.birth}` }), false);
  assert.equal(await readProcessIdentity(leader), undefined);
  assert.deepEqual((await readProcessTable(undefined, leader)).map(row => row.pid), [worker]);
  assert.equal(await groupLive(leader), true, 'the leader still has a running group member');
  assert.equal(groupState(leader), 'live');

  const originalReadFile = promises.readFile;
  const missingBootId = t.mock.method(promises, 'readFile', async (path, ...args) => {
   if (path === '/proc/sys/kernel/random/boot_id') throw Object.assign(Error('No such file'), {code:'ENOENT'});
   return originalReadFile(path, ...args);
  });
  syncBuiltinESMExports();
  try {
   await assert.rejects(processInfo(worker), error => error.processUnread === true,
    'a masked boot ID cannot establish that a live process is gone');
  } finally {
   missingBootId.mock.restore();
   syncBuiltinESMExports();
  }

  // A restricted proc mount may list a foreign PID but refuse its stat file.
  const readFileSync = fs.readFileSync;
  const restricted = t.mock.method(fs, 'readFileSync', (path, ...args) => {
   if (path === `/proc/${process.pid}/stat`) throw Object.assign(Error('Permission denied'), {code:'EACCES'});
   return readFileSync(path, ...args);
  });
  syncBuiltinESMExports();
  try {
   assert.equal(await groupLive(leader), true, 'an unreadable row does not mask a visible live member');
  } finally {
   restricted.mock.restore();
   syncBuiltinESMExports();
  }

  // A new member can appear after enumeration but before its parent is read as a zombie.
  const originalReaddir = fs.readdirSync;
  let listed = false;
  const racing = t.mock.method(fs, 'readdirSync', (path, ...args) => {
   const entries = originalReaddir(path, ...args);
   if (path !== '/proc' || listed) return entries;
   listed = true;
   return entries.filter(entry => entry !== String(worker));
  });
  syncBuiltinESMExports();
  try {
   assert.equal(await groupLive(leader), true, 'a process added during the snapshot keeps group custody');
  } finally {
   racing.mock.restore();
   syncBuiltinESMExports();
  }

  const kill = process.kill;
  const denied = t.mock.method(process, 'kill', (pid, signal) => {
   if (pid === -leader && signal === 'SIGTERM') throw Object.assign(Error('Permission denied'), {code:'EPERM'});
   return kill(pid, signal);
  });
  try { await assert.rejects(stopGroup(leader), error => error.livePids?.includes(worker) && error.message.includes(String(worker))); }
  finally { denied.mock.restore(); }
  await stopGroup(leader, 'SIGTERM', 50);
  assert.equal(await state(worker), 'Z', 'cleanup escalated past SIGTERM');
  process.kill(-leader, 0);
  assert.equal(await groupLive(leader), false);
  assert.equal(groupState(leader), 'gone');
 } finally {
  lines.close();
  parent.stdin.end();
  assert.deepEqual(await closed, [0, null]);
 }
}
