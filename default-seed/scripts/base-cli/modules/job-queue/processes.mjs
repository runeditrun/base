import { readFile, readdir } from 'node:fs/promises';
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
export function pidExists(pid) {
  if (!Number.isInteger(pid) || pid < 1 || pid > 0x7fffffff) throw Error('Invalid process PID');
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
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      return { pid, start: `${boot.trim()}:${fields[19]}`, zombie: fields[0] === 'Z',
        title: command.replace(/\0/g, ' ').trim() };
    } catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') return null; throw unread(error); }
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
  for (const name of (await readdir('/proc')).filter(name => /^\d+$/.test(name))) {
    try {
      const stat = await readFile(`/proc/${name}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (Number(fields[2]) === pgid && fields[0] !== 'Z') return true;
    } catch (error) { if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error; }
  }
  return false;
}

export async function deliverGroupSignal(pgid, signal, { send = signalGroup, live = groupLive } = {}) {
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
    if (ownsChild() || !pidExists(owner.pid)) return true;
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
