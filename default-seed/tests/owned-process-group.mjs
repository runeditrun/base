import { groupLive } from '../scripts/base-cli/modules/job-queue/processes.mjs'

// Only the PID captured at our detached spawn is an owned POSIX group ID.
// Never select processes by name, port, or a subsequently discovered PID.
export async function liveOwnedGroup(pid) {
  if (!pid) return false
  if (process.platform === 'linux') return groupLive(pid)
  try { process.kill(-pid, 0); return true }
  catch (error) {
    if (error.code === 'ESRCH') return false
    if (error.code === 'EPERM') return await groupLive(pid) !== false
    throw error
  }
}

export function signalOwnedGroup(pid, signal) {
  if (!pid) return
  try { process.kill(-pid, signal) }
  catch (error) { if (error.code !== 'ESRCH') throw error }
}
