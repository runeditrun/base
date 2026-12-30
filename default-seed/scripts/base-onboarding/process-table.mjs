import { execFile } from 'node:child_process'
import { readFile, readdir, stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { busyFailure } from './failures.mjs'

const execute = promisify(execFile)
// One bounded wait for any process inspection; a loaded machine can take over a
// second to list processes, which must not abort an otherwise healthy cleanup.
export const inspectionMs = 5000
// A snapshot taken while processes start or exit can hold a row ps has not yet
// finished, or ps itself can fail for an instant. Such a read says nothing
// about ownership; it is repeated within the same bound rather than ending a
// launch whose own processes are accounted for.
const transient = (message) => Object.assign(new Error(message), { transient: true })
// A read that ran out of time answered nothing: it is "unknown", never "gone" and
// never "foreign". Callers that only keep bookkeeping look again (untilAnswered).
export const expired = (message, cause) => Object.assign(new Error(message, cause ? { cause } : undefined), { inspectionExpired: true })
// A sandbox (Codex workspace-write on macOS) refuses to start ps at all. That is
// the host's answer, not a slow or racing read: it is never retried, and a caller
// that inspects processes rer did not start skips that inspection with one line.
export const hostRefused = (error) => Boolean(error?.hostRefused)
export const refusedByHost = (error) => [126, 127, 'EPERM', 'EACCES', 'ENOENT'].includes(error?.code)
export const refusal = (error) => refusedByHost(error)
  ? Object.assign(new Error('This computer does not let rer list its processes (ps was refused, as in a sandbox).', { cause: error }), { hostRefused: true })
  : undefined
const retryMs = 10
// A busy machine can starve ps, or this process, past the ordinary bound while
// the read itself is healthy; its finished output can even be queued behind
// the deadline timer. Such a read is not a failure of the caller's work: the
// same in-flight read is awaited for a bounded extension, with a warning, and
// only an inspection that also outlives the extension fails.
export const extensionMs = 25000
async function withinBound(timeout, attempt, extension = extensionMs) {
  const deadline = Date.now() + timeout + extension
  const slow = setTimeout(() => process.emitWarning(
    `Process inspection is taking longer than ${timeout} ms on a busy machine; waiting up to ${extension} ms more.`,
    { code: 'RER_PROCESS_INSPECTION_SLOW' }), timeout)
  slow.unref()
  try {
    for (;;) {
      try { return await attempt(Math.max(1, deadline - Date.now())) } catch (error) {
        if (!error.transient) throw error
        if (Date.now() + retryMs >= deadline) throw Object.assign(error, { inspectionExpired: true })
        await delay(retryMs)
      }
    }
  } finally { clearTimeout(slow) }
}
export const validPid = (pid) => Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff

// Inspect numeric identity and the executable name, never private argv.
// Linux's start ticks distinguish recycled PIDs more precisely than ps lstart.
async function linuxProcess(pid, pgid, signal) {
  for (;;) {
    signal.throwIfAborted()
    let text
    try { text = await readFile(`/proc/${pid}/stat`, { encoding: 'utf8', signal }) } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') return
      throw error
    }
    const group = pgid ?? Number(text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)[2])
    if (pgid === undefined && group === 0) return // Kernel tasks cannot belong to an owned detached group.
    let member
    try { member = parseLinuxProcess(pid, group, text) } catch {
      // Procfs may finish an already-open read while its task is exiting or
      // replacing its thread leader. An invalid snapshot never grants identity:
      // reconcile this same PID until valid, gone, or the inspection aborts.
      await delay(5, undefined, { signal }); continue
    }
    if (!member) return
    try { return { ...member, uid: (await stat(`/proc/${pid}`)).uid } }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') return; throw error }
  }
}

export function parseLinuxProcess(pid, pgid, text) {
  if (!validPid(pid) || !validPid(pgid) || !text.startsWith(`${pid} (`) || !text.includes(') ')) {
    throw new Error('Invalid process identity.')
  }
  const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)
  const ppid = Number(fields[1])
  if (Number(fields[2]) !== pgid) return
  if (!Number.isSafeInteger(ppid) || ppid < 0 || !/^\d+$/.test(fields[19])) {
    throw new Error('Invalid process identity.')
  }
  // An unreaped Linux task retains its PID and group, but can no longer run.
  if ((fields[0] === 'Z' || fields[0] === 'X') && fields[17] === '1') return
  return { pid, ppid, pgid, state: fields[0], birth: fields[19], command: text.slice(text.indexOf('(') + 1, text.lastIndexOf(')')) }
}

async function processGroup(pgid, signal) {
  if (process.platform === 'linux') {
    // Minimal Linux containers need not install ps. Procfs provides exact
    // start ticks. Exited tasks are excluded even when PID 1 never reaps them.
    const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name)).map(Number).filter(validPid)
    const group = []
    for (let offset = 0; offset < pids.length; offset += 16) {
      signal.throwIfAborted()
      const members = await Promise.all(pids.slice(offset, offset + 16).map((pid) => linuxProcess(pid, pgid, signal)))
      group.push(...members.filter(Boolean))
    }
    return group
  }
  let stdout
  try {
    ({ stdout } = await execute('/bin/ps', [
      '-ax', '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid=', '-o', 'uid=', '-o', 'stat=', '-o', 'lstart=',
    ], { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, signal, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 }))
  } catch (error) { if (signal.aborted) throw error; throw refusal(error) ?? transient('Could not read process identities.') }
  // macOS ps can print UID -2. Keep it distinct from the caller in both listings.
  const group = []
  for (const line of stdout.split('\n').filter((line) => line.trim())) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+|-2)\s+(\S+)\s+(.{24})\s*$/)
    if (!match) throw transient('Could not read process identities.')
    const [, id, parent, groupId, uid, state, birth] = match
    const pid = Number(id)
    const ppid = Number(parent)
    if (pgid === undefined && (pid === 0 || Number(groupId) === 0)) continue
    if (pgid !== undefined && Number(groupId) !== pgid) continue
    if (!validPid(pid) || !validPid(Number(groupId)) || !Number.isSafeInteger(ppid) || ppid < 0 || !Number.isFinite(Date.parse(birth))) {
      throw transient('Invalid process identity.')
    }
    group.push({ pid, ppid, pgid: Number(groupId), uid: Number(uid), state, birth })
  }
  return group
}

// Executable inspection is limited to owned candidates. Asking macOS ps for
// comm across every user process invokes expensive argv lookups and can make
// cleanup slower than the existing bounded shutdown contract.
export async function readProcessIdentity(pid, timeout = inspectionMs) {
  if (!validPid(pid) || !(timeout > 0)) throw new Error('Invalid process identity deadline.')
  if (process.platform === 'linux') return withinBound(timeout, (remaining) => linuxProcess(pid, undefined, AbortSignal.timeout(remaining)))
  return withinBound(timeout, (remaining) => psIdentity(pid, remaining))
}

// macOS ps comm is read from the process's own argv, which process.title
// rewrites (the job supervisor retitles itself after launch). ucomm is the
// kernel's executable name: set only by exec, so it survives a retitle.
async function psIdentity(pid, timeout) {
  let stdout
  try {
    ({ stdout } = await execute('/bin/ps', ['-p', String(pid), '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid=', '-o', 'uid=', '-o', 'stat=', '-o', 'lstart=', '-o', 'ucomm='],
      { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }))
  } catch (error) { if (error.code === 1 && !error.stdout?.trim()) return; throw refusal(error) ?? transient('Could not inspect process identity.') }
  const match = stdout.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+|-2)\s+(\S+)\s+(.{24})\s+(.+?)\s*$/)
  if (!match) throw transient('Invalid process identity.')
  const [, id, parent, groupId, uid, state, birth, command] = match
  if (Number(id) !== pid || !validPid(Number(groupId)) || !Number.isFinite(Date.parse(birth + ' UTC'))) throw transient('Invalid process identity.')
  return { pid, ppid: Number(parent), pgid: Number(groupId), uid: Number(uid), state, birth, command }
}

// `read` is the process edge: it returns the table or throws; tests supply a
// failing one.
export async function readProcessTable(timeout = inspectionMs, pgid, read = processGroup, extension = extensionMs) {
  if (!(timeout > 0)) throw new Error('Process inspection deadline expired.')
  return withinBound(timeout, async (remaining) => {
    const controller = new AbortController()
    let timer
    try {
      return await Promise.race([read(pgid, controller.signal), new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(expired('Process inspection deadline expired.'))
        }, remaining)
      })])
    } finally { clearTimeout(timer) }
  }, extension)
}

// Linux reads omit exited processes. Darwin's ps rows still include zombies.
export const exitedMember = member => process.platform !== 'linux' && member.state?.startsWith('Z')

// Custody follows a process lifetime: exec changes its executable name without
// changing its PID or start time. Names are metadata, never lifetime identity.
export const sameBirth = (left, right) => validPid(left?.pid) && left.pid === right?.pid && left.birth === right?.birth

// A busy machine can keep ps (or this process) from answering within one read's
// bound while nothing is wrong. Where the read only keeps custody bookkeeping, an
// expired read is looked at again, each time with twice the bound, so a uniformly
// slow read is eventually given the time it needs. Only an inspection that answers
// nothing for busyInspectionMs is a hung ps; it ends with the step a person can take.
export const busyInspectionMs = 600000
export async function untilAnswered(attempt, outer = busyInspectionMs) {
  const started = Date.now()
  for (let timeout = inspectionMs; ; timeout *= 2) {
    try { return await attempt(Math.max(1, Math.min(timeout, started + outer - extensionMs - Date.now()))) } catch (error) {
      if (!error?.inspectionExpired) throw error
      const waited = Math.round((Date.now() - started) / 1000)
      if (Date.now() - started >= outer - extensionMs) {
        throw Object.assign(busyFailure(`Process inspection did not answer for ${waited} seconds, so rer could not account for the processes its command starts and stops; nothing it could not identify was signalled. This computer is too busy or a ps process is stuck: wait for its load to fall (or end the stuck ps in Activity Monitor), then run the same command again.`), { cause: error })
      }
      process.emitWarning(`Process inspection has not answered after ${waited} s on a busy machine; looking again (up to ${Math.round(outer / 1000)} s in all).`,
        { code: 'RER_PROCESS_INSPECTION_SLOW' })
    }
  }
}
