import { readFile } from 'node:fs/promises';
import { readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
const execute = promisify(execFile);

// A read that fails (as opposed to finding no such process, which is null) is
// marked processUnread: the process is unknown, never gone.
const unread = error => Object.assign(error, { processUnread: true });
// Older records can have the sentinel instead of an observed birth. Treat it
// as missing evidence on either side of a comparison.
export const unverifiedStart = 'unverified';
export const refusedByHost = error => [126, 127, 'EPERM', 'EACCES', 'ENOENT'].includes(error?.code);
export const ownStart = Math.floor(Date.now() - process.uptime() * 1000);
let refusalNoted = false;
// The line is said once per command: the rer that says it marks its environment,
// and the rer commands it starts inherit the mark.
export function noteRefusal() {
  if (refusalNoted || process.env.RER_PROCESS_TABLE_REFUSED === '1') return;
  refusalNoted = true;
  process.env.RER_PROCESS_TABLE_REFUSED = '1';
  process.stderr.write('rer: this computer does not let rer list processes (ps is unavailable). Rer checks its own processes using their recorded identities and kernel liveness.\n');
}
// comm is parenthesized and can itself contain spaces, newlines and ')'.
function linuxFields(stat) {
  const end = stat.lastIndexOf(') ');
  const fields = stat.slice(end + 2).trim().split(/\s+/);
  // During release_task Linux can still return a stat line after detaching
  // the task from its PID group. This snapshot identifies no live member.
  if (end >= 0 && fields[2] === '-1' && fields[17] === '0' && /^\d+$/.test(fields[19])) {
    throw Object.assign(new Error('Linux process was reaped during inspection'), {code:'ESTALE'});
  }
  if (end < 0 || !/^[A-Za-z]$/.test(fields[0]) || !/^\d+$/.test(fields[19]) || !/^[1-9]\d*$/.test(fields[17])) throw Error('Invalid Linux process stat');
  return fields;
}
// A zombie thread-group leader may still have executing sibling threads.
const exited = fields => (fields[0] === 'Z' || fields[0] === 'X') && fields[17] === '1';

export function pidExists(pid) {
  if (!Number.isInteger(pid) || pid < 1 || pid > 0x7fffffff) throw Error('Invalid process PID');
  if (process.platform === 'linux') {
    try { return !exited(linuxFields(readFileSync(`/proc/${pid}/stat`, 'utf8'))); }
    catch (error) {
      if (!['ENOENT', 'ESRCH', 'ESTALE', 'EPERM', 'EACCES'].includes(error.code)) throw error;
      // Restricted procfs: keep an existing holder until exit can be proved.
    }
  }
  return pidAllocated(pid);
}

function pidAllocated(pid) {
  try { process.kill(pid, 0); }
  catch (error) { if (error.code === 'ESRCH') return false; if (error.code !== 'EPERM') throw error; }
  return true;
}

// A Node stamp is slightly later than its kernel birth. A later observed
// birth proves replacement; an earlier one cannot prove ownership.
export function replaced(owner, current) {
  if (current.start === unverifiedStart || current.start === undefined) return false;
  if (owner.start && owner.start !== unverifiedStart && !Number.isFinite(owner.start)) return current.start !== owner.start;
  const stamp = owner.startedAt ?? owner.start;
  return process.platform === 'darwin' && Number.isFinite(stamp) && Date.parse(current.start + ' UTC') > stamp;
}

export async function processInfo(pid, { quiet = false } = {}) {
  if (!Number.isInteger(pid) || pid < 1) throw Error('Invalid process PID');
  if (process.platform === 'linux') {
    try {
      const [stat, boot, command] = await Promise.all([readFile(`/proc/${pid}/stat`, 'utf8'),
        readFile('/proc/sys/kernel/random/boot_id', 'utf8'), readFile(`/proc/${pid}/cmdline`, 'utf8')]);
      const fields = linuxFields(stat);
      return { pid, start: `${boot.trim()}:${fields[19]}`, zombie: exited(fields),
        title: command.replace(/\0/g, ' ').trim() };
    } catch (error) {
      // ENOENT can mean hidden procfs, including boot_id, rather than a freed PID.
      // A zombie still reserves its group ID, so use the kernel allocation probe.
      if (['ENOENT', 'ESRCH', 'ESTALE'].includes(error.code) && !pidAllocated(pid)) return null;
      throw unread(error);
    }
  }
  if (process.platform !== 'darwin') throw Error('Job queue supports macOS and Linux');
  try {
    const { stdout } = await execute('/bin/ps', ['-p', String(pid), '-o', 'lstart=', '-o', 'stat=', '-o', 'command='],
      { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, timeout: 5000, killSignal: 'SIGKILL' });
    const match = stdout.trim().match(/^(.{24})\s+(\S+)\s+(.*)$/);
    if (!match) throw Error(`Cannot inspect process ${pid}`);
    return { pid, start: match[1], zombie: match[2].startsWith('Z'), title: match[3] };
  } catch (error) {
    if (refusedByHost(error) || error.code === 1 && !error.stderr?.trim()) {
      if (!quiet && refusedByHost(error)) noteRefusal();
      return pidExists(pid) ? { pid, start: unverifiedStart, zombie: false, title: undefined } : null;
    }
    throw unread(error);
  }
}

export function signalGroup(pgid, signal) {
  try { process.kill(-pgid, signal); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

// An empty listing is meaningful only in our PID namespace on an unfiltered
// procfs. hidepid can hide live members of a group even when killpg finds it.
function completeProcfs() {
  if (readlinkSync('/proc/self') !== String(process.pid)) return false;
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8').split('\n')
    .filter(line => line.split(' ')[4] === '/proc');
  if (mounts.length !== 1) return false;
  const [mount, filesystem] = mounts[0].split(' - ');
  const [type, , options] = filesystem.split(' ');
  return mount.split(' ')[3] === '/' && type === 'proc' && options.split(',').every(option =>
    !option.startsWith('hidepid=') || ['hidepid=0', 'hidepid=off'].includes(option));
}

// Return observed live PIDs, [] for confirmed exit, or undefined if a
// still-existing group could have a member outside this snapshot.
export function linuxGroupPids(pgid) {
  const exists = () => {
    try { return signalGroup(pgid, 0); }
    catch (error) { if (error.code === 'EPERM') return true; throw error; }
  };
  if (!exists()) return [];
  const pids = [];
  let sawExited = false, unreadable = false;
  const listed = readdirSync('/proc');
  for (const name of listed) {
    if (!/^\d+$/.test(name)) continue;
    let fields;
    try { fields = linuxFields(readFileSync(`/proc/${name}/stat`, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') continue;
      if (['EACCES', 'EPERM', 'ESTALE'].includes(error.code)) {
        unreadable = true;
        continue;
      }
      throw error;
    }
    if (Number(fields[2]) !== pgid) continue;
    if (exited(fields)) sawExited = true;
    else pids.push(Number(name));
  }
  if (pids.length) return pids;
  if (sawExited && !unreadable && completeProcfs()) {
    // A member can fork after the listing and appear exited by the time its
    // stat is read. Leave custody active if a new PID could be that child.
    const inspected = new Set(listed);
    if (readdirSync('/proc').every(name => !/^\d+$/.test(name) || inspected.has(name))) return [];
  }
  return exists() ? undefined : [];
}

export async function groupLive(pgid) {
  if (process.platform === 'darwin') {
    let stdout;
    // Where ps is refused, killpg's EPERM cannot establish an empty group.
    try { ({ stdout } = await execute('/bin/ps', ['-A', '-o', 'pgid=', '-o', 'stat='], { timeout: 5000, killSignal: 'SIGKILL' })); }
    catch { return undefined; }
    // A member already exiting (stat flag E) cannot be signalled and is ending,
    // like a zombie; killpg answers EPERM for a group of only such members.
    return stdout.trim().split('\n').some(line => {
      const [group, state] = line.trim().split(/\s+/);
      return Number(group) === pgid && !state.startsWith('Z') && !state.includes('E');
    });
  }
  const pids = linuxGroupPids(pgid);
  // A filtered snapshot of a group the kernel still sees stays occupied.
  return pids?.length !== 0;
}

export async function deliverGroupSignal(pgid, signal, { send = signalGroup, live = groupLive } = {}) {
  if (signal === 0 && process.platform === 'linux') return live(pgid);
  try { return send(pgid, signal); }
  catch (error) {
    // Darwin excludes zombies in killpg and can return EPERM for a stopped group.
    // Completion requires independent evidence; a live/unknown group stays held.
    if (error.code === 'EPERM') {
      const occupied = await live(pgid);
      if (occupied !== true) return occupied;
    }
    throw error;
  }
}

// A group ID cannot be reused while the old group has surviving members (POSIX).
// A live replacement leader is never signalled; both platforms check its unique title.
export async function stopGroup(owner, graceMs, ownsChild = () => false) {
  if (!owner?.pgid) return true;
  if (!Number.isInteger(owner.pgid) || owner.pgid < 2 || owner.pgid !== owner.pid)
    throw Error('Invalid lease process group');
  const maySignal = async () => {
    // A waitable replacement leader is dead, but its group can still contain
    // live processes. Check its birth before granting group signal authority.
    if (ownsChild() || process.platform !== 'linux' && !pidExists(owner.pid)) return true;
    const current = await processInfo(owner.pid).catch(error => {
      if (!error.processUnread) throw error;
      return undefined;
    });
    if (current === undefined) return undefined;
    if (!current) return true;
    if (replaced(owner, current)) return false;
    if (!current.zombie && owner.marker && current.title) return current.title.includes(owner.marker);
    if (current.start !== unverifiedStart && current.start === owner.start) return true;
    // If the group really has gone, there is nothing left to stop. No other
    // answer grants authority over a live PID whose birth could not be read.
    if (await deliverGroupSignal(owner.pgid, 0) === false) return false;
    return undefined;
  };
  const initial = await maySignal();
  if (initial !== true) return initial === false;
  const sent = await deliverGroupSignal(owner.pgid, 'SIGTERM');
  if (sent !== true) return sent === false;
  await delay(graceMs);
  // Check again immediately before escalation, including the recycled PID case.
  const remaining = await maySignal();
  if (remaining !== true) return remaining === false;
  return await deliverGroupSignal(owner.pgid, 'SIGKILL') !== undefined;
}
