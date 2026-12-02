import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const execute = promisify(execFile)
export const validPid = (pid) => Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff
export const currentStart = Math.floor(Date.now() - 1000 * process.uptime())
export const inspectionUnavailable = Symbol('process start unavailable')
export const processExited = Symbol('process exited, not reaped')

// A process start time distinguishes a live owner from an unrelated process that
// reused its PID. Linux reports start ticks since boot; elsewhere ps reports a
// one-second start time, read in UTC so every caller sees the same value.
// Returns undefined when no process has this PID, and processExited when only
// a zombie does: an exited process its parent has not reaped (a container with
// no init leaves these for good) holds nothing, though kill(pid, 0) still
// answers for it.
// An unavailable ps cannot establish whether the PID has been reused.
export async function processStart(pid) {
  if (!validPid(pid)) throw new Error('Invalid process identity.')
  if (process.platform === 'linux') {
    let text
    try { text = await readFile(`/proc/${pid}/stat`, 'utf8') } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') return undefined
      throw error
    }
    const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)
    if ((fields[0] === 'Z' || fields[0] === 'X') && fields[17] === '1') return processExited
    if (!/^\d+$/.test(fields[19] ?? '')) throw new Error('Invalid process identity.')
    return `linux:${fields[19]}`
  }
  let stdout
  try {
    ({ stdout } = await execute('/bin/ps', ['-o', 'stat=', '-o', 'lstart=', '-p', String(pid)], {
      env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, killSignal: 'SIGKILL', timeout: 5000,
    }))
  } catch (error) {
    // ps exits 1 when the PID does not exist.
    if (error.code === 1 && !error.stderr?.trim() && !error.stdout?.trim()) return undefined
    return inspectionUnavailable
  }
  const [, state, lstart] = stdout.trim().match(/^(\S+)\s+(.*)$/) ?? []
  if (!state) return undefined
  if (state.startsWith('Z')) return processExited
  const started = Date.parse(`${lstart} UTC`)
  if (!Number.isFinite(started)) throw new Error('Invalid process identity.')
  return `ps:${started}`
}
