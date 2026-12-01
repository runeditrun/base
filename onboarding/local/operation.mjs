import { randomUUID } from 'node:crypto'
import { link, lstat, open, readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { privateDirectory } from './files.mjs'
import { processStart } from './process-table.mjs'
import {processName,inspectionContext,uncheckedInspection} from '../process-diagnostics.mjs'

const readOwner = async (path) => { try { return JSON.parse(await readFile(path, 'utf8')) } catch { return undefined } }
const ago = (started) => { const seconds = Math.max(0, Math.round((Date.now() - Date.parse(started)) / 1000)); return Number.isFinite(seconds) ? `${seconds} s ago` : 'at an unknown time' }
// A server holds the state for as long as it runs; anything else (build, setup, deploy, a dry run) ends by itself.
const serving = (action) => /^(dev|preview)\b/.test(action ?? '')
const holder = (owner) => `rer ${owner.action} (PID ${owner.pid}, started ${owner.started}, ${ago(owner.started)}${owner.checkout ? `, in ${owner.checkout}` : ''})`
const busy = async (path) => {
 const owner = await readOwner(path)
 const pid=Number.isSafeInteger(owner?.pid)&&owner.pid>0?owner.pid:undefined;
 if (pid && typeof owner.action === 'string') {
  const stop = serving(owner.action) ? `Stop it with ~/.local/bin/rer ${owner.action.split(' ')[0]} --stop, then run this command again.` : `It ends by itself; run this command again when it has, or stop PID ${pid} if it is stuck.`
  return Object.assign(new Error(`An active local operation owns this checkout's state: ${holder(owner)}. ${stop}`), {code: 'LOCAL_OPERATION_BUSY', ownerPid: pid, owner})
 }
 let command='process';
 if(pid)try{command=await processName(pid,inspectionContext({budgetMs:1000}));}catch(error){if(!uncheckedInspection(error))throw error;}
 const identity=pid?`PID ${pid} (${command}), not started by this rer`:'an unidentified process';
 return Object.assign(new Error(`An active local operation owns the state: ${identity}. Stop it with ~/.local/bin/rer dev --stop or ~/.local/bin/rer preview --stop; for an unmanaged process, stop PID ${pid ?? 'shown in the lock'} before retrying.`), {code: 'LOCAL_OPERATION_BUSY', ownerPid: pid});
}
const graceMs = 10000
const waitLimitMs = 20 * 60 * 1000

// The rer command this process runs, as the lock records it: its verb, and --dry-run when given. Never its other
// arguments, which can carry values.
export function runningAction(argv = process.argv) {
  const args = argv.slice(2), verb = args.find((arg) => !arg.startsWith('-')) ?? 'command'
  return args.includes('--dry-run') ? `${verb} --dry-run` : verb
}

// Setup holds this lock through its nested build and migration commands. A
// separate build/setup cannot restore credentials into another active build.
// The lock and every takeover guard record the owner's PID and start time, so a
// PID reused by an unrelated process never keeps a dead owner's lock alive.
// The record names the command that holds it, so a second command can say what it waits on: a holder that ends by
// itself is waited on (bounded, with the elapsed time shown); a running server is refused with its stop command.
export async function localOperation(root, inheritedToken, { report = (line) => process.stderr.write(line + '\n'), delayMs = 1000 } = {}) {
  const directory = join(root, '.wrangler/local-operation')
  await privateDirectory(root, directory)
  const path = join(directory, 'active.json'), started = Date.now()
  let told = 0
  for (;;) {
    try { return await fileOperation(path, inheritedToken, busy, { action: runningAction(), checkout: root, started: new Date().toISOString() }) }
    catch (error) {
      const owner = error.owner
      if (error.code !== 'LOCAL_OPERATION_BUSY' || !owner || serving(owner.action) || Date.now() - started > waitLimitMs) throw error
      if (Date.now() - told >= 30000) { told = Date.now(); report(`Waiting for ${holder(owner)} to finish before rer ${runningAction()} starts (waited ${Math.round((Date.now() - started) / 1000)} s; at most ${waitLimitMs / 60000} min).`) }
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
}

// Shared with hosted deploy state: the same dead-process takeover and exclusive
// guard protect both operations without deleting a live writer's lock.
export async function fileOperation(path, inheritedToken, onBusy = busy, details = {}) {
  if (inheritedToken) {
    let owner
    try { owner = JSON.parse(await readFile(path, 'utf8')) } catch { /* Fixed diagnostic below. */ }
    if (owner?.token !== inheritedToken || !Number.isSafeInteger(owner.pid) || owner.pid <= 0) {
      throw new Error('The parent local setup operation is no longer active. Run the command again.')
    }
    if (!await ownerAlive(owner)) throw new Error('The parent local setup process has stopped. Run the command again.')
    return { token: inheritedToken, release: async () => {} }
  }
  const self = await currentProcess()
  let file
  for (let attempt = 0; !file; attempt++) {
    try { file = await open(path, 'wx', 0o600) } catch (error) {
      if (error.code !== 'EEXIST') throw error
      // A killed process cannot release its lock. Take over only when the
      // recorded process is gone; a half-written file gets a short grace.
      if (attempt === 0 && await takeOver(path)) continue
      throw await onBusy(path)
    }
  }
  const token = randomUUID()
  try { await file.writeFile(JSON.stringify({ ...details, ...self, token })) } finally { await file.close() }
  const acquired = await identity(path)
  return { token, release: async () => {
    let owner
    try { owner = JSON.parse(await readFile(path, 'utf8')) } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }
    if (owner.token === token && await identity(path) === acquired) await unlink(path).catch(missing)
  } }
}

async function currentProcess() {
  return { pid: process.pid, start: await processStart(process.pid) }
}

// A recorded owner is alive only while its PID exists and, when the record
// carries a start time, that PID still names the same process.
export async function ownerAlive(owner) {
  try { process.kill(owner.pid, 0) } catch (error) {
    if (error.code === 'ESRCH') return false
    if (error.code !== 'EPERM') throw error
  }
  if (typeof owner.start !== 'string') return true
  return await processStart(owner.pid) === owner.start
}

// Removing a stale lock by name alone could remove a lock another starter has
// just created. Every starter that judged the same stale file competes for one
// exclusive guard named after that file's identity; only the guard holder may
// remove it, and only while the path still names that exact file. A new lock
// has a new identity. Keep the judged descriptor open through the takeover:
// otherwise its deleted inode can be reused by a new lock while a delayed
// contender still holds the old identity. Filesystem timestamps do not make
// inode reuse an exclusive ownership primitive.
async function takeOver(path) {
  const stale = await staleIdentity(path)
  if (stale === undefined) return false
  if (stale === null) return true // Already gone: retry the exclusive create.
  const { handle, id: judged } = stale
  try {
    const guardPath = `${path}.takeover-${judged}`
    let guard
    for (let attempt = 0; !guard; attempt++) {
      try { guard = await open(guardPath, 'wx', 0o600) } catch (error) {
        if (error.code !== 'EEXIST') throw error
        // Another starter is taking over; it, or a faster starter, owns the lock.
        // A guard whose owner was killed is removed once, after its grace.
        if (attempt > 0 || !await removeAbandonedGuard(guardPath, path)) return false
      }
    }
    try {
      await guard.writeFile(JSON.stringify(await currentProcess()))
      const current = await identity(path)
      if (current === judged) await unlink(path).catch(missing)
      return true
    } finally {
      await guard.close()
      await unlink(guardPath).catch(missing)
    }
  } finally { await handle.close() }
}

// Returns the identity of a stale lock, null when the lock is already gone, or
// undefined when a live (or freshly created) lock holds the path. Judge and
// identify through one descriptor so the verdict belongs to that exact file.
async function staleIdentity(path) {
  let handle
  try { handle = await open(path, 'r') } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  let retained = false
  try {
    const status = await handle.stat({ bigint: true })
    const id = key(status)
    try {
      const recorded = JSON.parse(await handle.readFile('utf8'))
      // Older deploy locks contain only a PID. Keep a live legacy holder; a
      // dead one is safe to recover just like a structured operation record.
      const owner = Number.isSafeInteger(recorded) ? { pid: recorded } : recorded
      if (Number.isSafeInteger(owner.pid) && owner.pid > 0) {
        if (await ownerAlive(owner)) return undefined
        retained = true
        return { handle, id }
      }
    } catch { /* Half-written or unreadable: judged by age below. */ }
    if (Date.now() - Number(status.mtimeMs) <= graceMs) return undefined
    retained = true
    return { handle, id }
  } finally { if (!retained) await handle.close() }
}

// A takeover guard left by a killed starter would otherwise block every later
// build. After the grace, a guard whose recorded owner is gone (or that was
// never written) is moved aside and removed. The move is checked against the
// judged file; a guard created meanwhile is put back, never discarded.
async function removeAbandonedGuard(guardPath, lockPath) {
  let handle
  try { handle = await open(guardPath, 'r') } catch (error) {
    if (error.code === 'ENOENT') return true
    throw error
  }
  let judged
  try {
    const status = await handle.stat({ bigint: true })
    if (Date.now() - Number(status.mtimeMs) <= graceMs) return false
    let owner
    try { owner = JSON.parse(await handle.readFile('utf8')) } catch { /* Never written: abandoned. */ }
    if (Number.isSafeInteger(owner?.pid) && owner.pid > 0 && await ownerAlive(owner)) {
      throw new Error(`A stale-lock takeover has held ${guardPath} for more than ${graceMs / 1000} s. If no local setup or build is running, delete it and ${lockPath}, then run again.`)
    }
    judged = movedKey(status)
  } finally { await handle.close() }
  const aside = `${guardPath}.abandoned-${randomUUID()}`
  try { await rename(guardPath, aside) } catch (error) {
    if (error.code === 'ENOENT') return true
    throw error
  }
  if (movedKey(await lstat(aside, { bigint: true })) !== judged) {
    // Another starter replaced the abandoned guard first. Restore its guard
    // without replacing a newer one, and let that starter finish.
    await link(aside, guardPath).catch((error) => { if (error.code !== 'EEXIST') throw error })
    await unlink(aside)
    return false
  }
  await unlink(aside)
  return true
}

const missing = (error) => { if (error.code !== 'ENOENT') throw error }

async function identity(path) {
  try { return key(await lstat(path, { bigint: true })) } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

// Compare metadata while the judged inode remains pinned by its descriptor.
const key = (status) => `${status.dev}-${status.ino}-${status.ctimeNs}`
// A rename changes ctime, so a moved file is matched by its unchanged fields.
const movedKey = (status) => `${status.dev}-${status.ino}-${status.birthtimeNs}-${status.mtimeNs}`
