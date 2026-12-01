import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const execute = promisify(execFile)
export const validPid = (pid) => Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff
// A sandbox (Codex workspace-write on macOS) refuses to start ps at all.
export const startUnreadable = (error) => Boolean(error?.startUnreadable)

// A process start time distinguishes a live owner from an unrelated process that
// reused its PID. Linux reports start ticks since boot; elsewhere ps reports a
// one-second start time, read in UTC so every caller sees the same value.
// Returns undefined when no process has this PID.
export async function processStart(pid) {
  if (!validPid(pid)) throw new Error('Invalid process identity.')
  if (process.platform === 'linux') {
    let text
    try { text = await readFile(`/proc/${pid}/stat`, 'utf8') } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') return undefined
      throw error
    }
    const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)
    if (!/^\d+$/.test(fields[19] ?? '')) throw new Error('Invalid process identity.')
    return `linux:${fields[19]}`
  }
  let stdout
  try {
    ({ stdout } = await execute('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
      env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, killSignal: 'SIGKILL', timeout: 5000,
    }))
  } catch (error) {
    // ps exits 1 when the PID does not exist.
    if (error.code === 1 && !String(error.stdout ?? '').trim()) return undefined
    if (/^spawn/.test(error.syscall ?? '') && ['EPERM', 'EACCES'].includes(error.code)) throw Object.assign(new Error('This computer does not let rer read process start times.', { cause: error }), { startUnreadable: true })
    throw error
  }
  if (!stdout.trim()) return undefined
  const started = Date.parse(`${stdout.trim()} UTC`)
  if (!Number.isFinite(started)) throw new Error('Invalid process identity.')
  return `ps:${started}`
}
