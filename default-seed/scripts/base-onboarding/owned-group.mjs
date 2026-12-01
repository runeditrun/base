import { setTimeout as delay } from 'node:timers/promises'
import { inheritedScopeTokens } from './process-scope.mjs'

// rer starts every command as the leader of its own process group (spawn
// `detached`), so the group ID is the child's PID and everything the command
// forks stays in that group. That group is rer's custody: rer signals it and
// asks the kernel whether it still has members. It never lists the host's
// processes, which a sandbox (Codex workspace-write) refuses.
//
// POSIX never gives a new process a PID equal to a live group's ID, so while the
// group has members its ID is ours; once kill(-pgid, 0) answers ESRCH the group
// is retired and never signalled again. Darwin answers EPERM for a group whose
// members are all zombies or already exiting: nothing in it can still run.
const pollMs = 25
const cleanupMs = 30000
// A nested rer (a command started by another rer's command) stops its own
// groups when it is asked to stop. It escalates sooner than the rer above it,
// so its groups are gone before that rer escalates to SIGKILL.
export function graceMs(environment = process.env) {
  return Math.max(500, 4000 / 2 ** inheritedScopeTokens(environment).length)
}

export function groupState(pgid) {
  try { process.kill(-pgid, 0); return 'live' }
  catch (error) {
    if (error.code === 'ESRCH') return 'gone'
    if (error.code === 'EPERM') return 'ending'
    throw error
  }
}

function signalGroup(pgid, signal) {
  try { process.kill(-pgid, signal); return 'live' }
  catch (error) {
    if (error.code === 'ESRCH') return 'gone'
    if (error.code === 'EPERM') return 'ending'
    throw new Error(`Could not send ${signal} to owned process group ${pgid}.`, { cause: error })
  }
}

async function settled(pgid, until) {
  for (;;) {
    const state = groupState(pgid)
    if (state !== 'live' || Date.now() >= until) return state
    await delay(pollMs)
  }
}

// Ask the whole group to stop, give it the grace, then SIGKILL what remains.
export async function stopGroup(pgid, signal = 'SIGTERM', grace = graceMs()) {
  const deadline = Date.now() + cleanupMs
  if (signalGroup(pgid, signal) !== 'live') return
  if (await settled(pgid, Math.min(deadline, Date.now() + grace)) !== 'live') return
  if (signalGroup(pgid, 'SIGKILL') !== 'live') return
  if (await settled(pgid, deadline) === 'live') throw new Error(`Owned processes remain in group ${pgid} after SIGKILL.`)
}
