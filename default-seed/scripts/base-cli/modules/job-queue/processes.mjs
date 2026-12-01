import { readFile, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
const execute = promisify(execFile);

// A read that fails (as opposed to finding no such process, which is null) is
// marked processUnread: the process is unknown, never gone.
const unread = error => Object.assign(error, { processUnread: true });
// A sandbox (Codex workspace-write on macOS) refuses to start ps at all. The
// kernel still answers whether a PID exists, so the read keeps that answer and
// marks the start time `unverified`: every rer in that sandbox records and
// compares the same value, and a process is never taken for another by a start
// time nobody could read. rer says so once, in one line.
export const unverifiedStart = 'unverified';
export const refusedByHost = error => /^spawn/.test(error?.syscall ?? '') && ['EPERM', 'EACCES'].includes(error.code);
let refusalNoted = false;
// The line is said once per command: the rer that says it marks its environment,
// and the rer commands it starts inherit the mark.
export function noteRefusal() {
  if (refusalNoted || process.env.RER_PROCESS_TABLE_REFUSED === '1') return;
  refusalNoted = true;
  process.env.RER_PROCESS_TABLE_REFUSED = '1';
  process.stderr.write('rer: this computer does not let rer list processes (ps is refused, as in a sandbox); rer goes on with the processes it started itself and checks other rer processes by PID alone.\n');
}
function existing(pid) {
  noteRefusal();
  try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return null; if (error.code !== 'EPERM') throw error; }
  return { pid, start: unverifiedStart, zombie: false, title: undefined };
}

export async function processInfo(pid) {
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
      { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
    const match = stdout.trim().match(/^(.{24})\s+(\S+)\s+(.*)$/);
    if (!match) throw Error(`Cannot inspect process ${pid}`);
    return { pid, start: match[1], zombie: match[2].startsWith('Z'), title: match[3] };
  } catch (error) { if (error.code === 1) return null; if (refusedByHost(error)) return existing(pid); throw unread(error); }
}

export function signalGroup(pgid, signal) {
  try { process.kill(-pgid, signal); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

async function groupLive(pgid) {
  if (process.platform === 'darwin') {
    let stdout;
    // Where ps is refused, killpg's EPERM is the only answer: no member rer may signal.
    try { ({ stdout } = await execute('/bin/ps', ['-A', '-o', 'pgid=', '-o', 'stat='])); }
    catch (error) { if (refusedByHost(error)) return false; throw error; }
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
    if (error.code === 'EPERM' && !await live(pgid)) return false;
    throw error;
  }
}

// A group ID cannot be reused while the old group has surviving members (POSIX).
// A live replacement leader is never signalled; both platforms check its unique title.
export async function stopGroup(owner, graceMs) {
  if (!owner?.pgid) return;
  if (!Number.isInteger(owner.pgid) || owner.pgid < 2 || owner.pgid !== owner.pid)
    throw Error('Invalid lease process group');
  const current = await processInfo(owner.pid);
  if (current && !current.zombie && (current.start !== owner.start
    || (owner.marker && current.title && !current.title.includes(owner.marker)))) return;
  if (await deliverGroupSignal(owner.pgid, 'SIGTERM')) {
    await delay(graceMs);
    // Check again immediately before escalation, including the recycled PID case.
    const after = await processInfo(owner.pid);
    if (after && !after.zombie && (after.start !== owner.start
      || (owner.marker && after.title && !after.title.includes(owner.marker)))) return;
    await deliverGroupSignal(owner.pgid, 'SIGKILL');
  }
}
