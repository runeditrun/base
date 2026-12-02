import { GIB } from './config.mjs';

const gib = bytes => `${(bytes / GIB).toFixed(1)} GiB`;
const duration = seconds => seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;

// The one line a launch prints while it waits: the job it waits behind (its
// label names the seed and verb, then its checkout and how long it has run)
// and why. A load or memory wait has no job ahead and gives only the reason.
export function waitingLine(wait) {
  const behind = wait.reasonCodes?.some(code => code === 'slots' || code === 'queue_order');
  const first = behind ? wait.ahead?.[0] : undefined;
  if (!first) return `waiting for a job slot: ${wait.reason}`;
  const more = wait.ahead.length - 1;
  const label = String(first.label).replace(/ \[[0-9a-f]{12}\]$/, '');
  const age = Number.isFinite(first.seconds) ? `, ${first.state === 'running' ? 'running' : 'queued'} ${duration(first.seconds)}` : '';
  return `waiting for a job slot behind ${label} in ${first.repository}${age}${more > 0 ? ` (and ${more} more ahead)` : ''}: ${wait.reason}`;
}

// What a queued job tells the person: its place, who is ahead of it (with their
// checkout paths), memory against the floor, and how to change that floor.
export function waitingMessage(wait) {
  const lines = [`Waiting to start (queue position ${wait.position}/${wait.queued}): ${wait.reason}.`];
  // A load wait has no start time to give: it ends when the 1-minute load falls, in queue order.
  if (wait.reasonCodes?.includes('load'))
    lines.push(`No start time can be given: this job starts, in queue order, when the load is ${wait.limits.loadThreshold} or below, and a busy computer can take many minutes. It keeps waiting; raise RER_JOBS_LOAD_THRESHOLD to start at a higher load.`);
  if (wait.ahead?.length) {
    lines.push(`Ahead of this job:`);
    for (const job of wait.ahead) lines.push(`  ${job.state}${Number.isFinite(job.seconds) ? ` ${duration(job.seconds)}` : ''}: ${job.label} in ${job.repository}`);
  }
  if (Number.isFinite(wait.resources?.availableMemoryBytes))
    lines.push(`Memory: ${gib(wait.resources.availableMemoryBytes)} available, floor ${gib(wait.limits.minFreeMemoryBytes)}. Change the floor with RER_JOBS_MIN_FREE_MEMORY_BYTES (bytes; 0 for no floor).`);
  return lines.join('\n');
}
