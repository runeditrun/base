import { setTimeout as delay } from 'node:timers/promises'
import { commandFailure } from './failures.mjs'
import { queueURL } from './queue.mjs'
import { inheritedScopeTokens } from './process-scope.mjs'

// rer starts every command as the leader of its own process group (spawn
// `detached`), so the group ID is the child's PID and everything the command
// forks stays in that group. That group is rer's custody: rer signals it and
// checks whether it still has live members. Darwin needs no process listing.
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

const { linuxGroupPids } = await import(new URL('processes.mjs', queueURL))

function liveFailure(message, pids) {
  return Object.assign(commandFailure(`${message} (PIDs ${pids.join(', ')}).`), { livePids: pids })
}

function signalGroup(pgid, signal) {
  if (!Number.isSafeInteger(pgid) || pgid < 2) throw new Error('Invalid owned process group.')
  try { process.kill(-pgid, signal); return 'live' }
  catch (error) {
    if (error.code === 'ESRCH') return 'gone'
    if (error.code === 'EPERM') {
      if (process.platform === 'darwin') return 'ending'
      if (process.platform === 'linux') {
        if (signal === 0) return 'live' // The group exists, inspect its members.
        const pids = linuxGroupPids(pgid)
        if (pids?.length === 0) return 'gone'
        if (pids) throw liveFailure(`Permission denied sending ${signal} to owned process group ${pgid}`, pids)
      }
    }
    throw new Error(`Could not send ${signal} to owned process group ${pgid} (${error.code}).`, { cause: error })
  }
}

export function groupState(pgid) {
  const state = signalGroup(pgid, 0)
  if (state !== 'live' || process.platform !== 'linux') return state
  return linuxGroupPids(pgid)?.length === 0 ? 'gone' : 'live'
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
  if (await settled(pgid, deadline) !== 'live') return
  if (process.platform === 'linux') {
    const pids = linuxGroupPids(pgid)
    if (pids?.length === 0) return
    if (pids) throw liveFailure(`Owned processes remain in group ${pgid} after SIGKILL`, pids)
    throw commandFailure(`Could not account for all members of owned process group ${pgid} after SIGKILL.`)
  }
  throw new Error(`Owned processes remain in group ${pgid} after SIGKILL.`)
}
