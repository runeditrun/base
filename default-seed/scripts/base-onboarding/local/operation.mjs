import { randomUUID } from 'node:crypto'
import { link, lstat, open, readFile, rename, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { privateDirectory } from './files.mjs'
import { processStart, startUnreadable, validPid } from './process-table.mjs'

const graceMs = 10000
const waitMs = 300000
const serverActions = new Set(['dev', 'preview', 'demo'])
const checkoutActions = new Set([...serverActions, 'install', 'setup', 'build', 'verify', 'deploy', 'export', 'import', 'reset', 'move', 'recover'])

function localContention(root, { progress, signal, wait = true }) {
  let deadline, reported
  return async path => {
    let owner
    try { owner = JSON.parse(await readFile(path, 'utf8')) } catch (error) {
      if (error.code === 'ENOENT') return // Released between the exclusive open and this read.
      if (!(error instanceof SyntaxError)) throw error
    }
    const pid = validPid(owner?.pid) ? owner.pid : undefined
    const action = checkoutActions.has(owner?.action) ? owner.action : undefined
    const checkout = typeof owner?.checkout === 'string' && isAbsolute(owner.checkout) ? owner.checkout : root
    const startedAt = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(owner?.startedAt) ? owner.startedAt : 'unrecorded'
    const name = `${action ? 'rer ' + action : 'a local operation (action unrecorded)'} in ${JSON.stringify(checkout)}`
    const detail = `${name} (start: ${startedAt}${pid ? ', PID ' + pid : ''})`
    const busy = message => Object.assign(new Error(message), { code: 'LOCAL_OPERATION_BUSY', ownerPid: pid })
    if (serverActions.has(action)) {
      const platform = owner.platform === 'container' ? ' --platform container' : ''
      const quoted = "'" + checkout.replaceAll("'", "'\\''") + "'"
      return busy(`Local state is held by ${detail}. Run rer ${action}${platform} --stop --cwd ${quoted}, then retry this command.`)
    }
    if (!wait) return busy(`Local state is held by ${detail}. Retry after it finishes.`)
    deadline ??= performance.now() + waitMs
    const remaining = deadline - performance.now()
    if (remaining <= 0) return busy(`Still waiting for ${detail} after ${waitMs / 1000} seconds. Let that operation finish, then retry this command.`)
    if (reported !== detail) {
      reported = detail
      progress?.(`Waiting for ${detail} to release local state (up to ${Math.ceil(remaining / 1000)} seconds left).\n`)
    }
    await delay(Math.min(1000, remaining), undefined, { signal })
  }
}

// Setup holds this lock through its nested build and migration commands. A
// separate build/setup cannot restore credentials into another active build.
// The lock and every takeover guard record the owner's PID and start time, so a
// PID reused by an unrelated process never keeps a dead owner's lock alive.
export async function localOperation(root, inheritedToken, { action, platform, progress, signal, wait } = {}) {
  const directory = join(root, '.wrangler/local-operation')
  await privateDirectory(root, directory)
  return fileOperation(join(directory, 'active.json'), inheritedToken, localContention(root, { progress, signal, wait }), {
    record: { action, platform, checkout: root }, signal,
  })
}

// Shared with hosted deploy state: the same dead-process takeover and exclusive
// guard protect both operations without deleting a live writer's lock.
export async function fileOperation(path, inheritedToken, onBusy, { record, signal } = {}) {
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
  let mayTakeOver = true
  while (!file) {
    signal?.throwIfAborted()
    try { file = await open(path, 'wx', 0o600) } catch (error) {
      if (error.code !== 'EEXIST') throw error
      // A killed process cannot release its lock. Take over only when the
      // recorded process is gone; a half-written file gets a short grace.
      if (mayTakeOver && await takeOver(path)) {
        mayTakeOver = false
        continue
      }
      const refusal = await onBusy(path)
      if (refusal) throw refusal
      mayTakeOver = true
    }
  }
  const token = randomUUID()
  const operation = record && { ...record, startedAt: new Date().toISOString() }
  try { await file.writeFile(JSON.stringify({ ...operation, ...self, token })) } finally { await file.close() }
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

// Where the host cannot read start times (a sandbox refuses ps), the record
// carries the PID alone, and is judged by the PID alone (ownerAlive).
async function currentProcess() {
  try { return { pid: process.pid, start: await processStart(process.pid) } }
  catch (error) { if (startUnreadable(error)) return { pid: process.pid }; throw error }
}

// A recorded owner is alive only while its PID exists and, when the record
// carries a start time, that PID still names the same process.
export async function ownerAlive(owner) {
  try { process.kill(owner.pid, 0) } catch (error) {
    if (error.code === 'ESRCH') return false
    if (error.code !== 'EPERM') throw error
  }
  if (typeof owner.start !== 'string') return true
  try { return await processStart(owner.pid) === owner.start }
  catch (error) { if (startUnreadable(error)) return true; throw error }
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
    const bytes = await handle.readFile('utf8')
    let recorded
    try { recorded = JSON.parse(bytes) } catch { /* Half-written: judged by age below. */ }
    // Older deploy locks contain only a PID. A valid record needs an answer
    // from the existing liveness check, even when process inspection is slow.
    const owner = Number.isSafeInteger(recorded) ? { pid: recorded } : recorded
    if (validPid(owner?.pid)) {
      if (await ownerAlive(owner).catch(() => true)) return undefined
    } else if (Date.now() - Number(status.mtimeMs) <= graceMs) return undefined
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
