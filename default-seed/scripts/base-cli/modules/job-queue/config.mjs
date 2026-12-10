import { totalmem } from 'node:os';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { rerHome } from '../../cli/rer-home.mjs';

export const GIB = 1024 ** 3;
export const TIMEOUT_EXIT = 75;
export const priorities = { owner: 0, normal: 1, background: 2 };
const names = { slots: 'SLOTS', loadThreshold: 'LOAD_THRESHOLD',
  minFreeMemoryBytes: 'MIN_FREE_MEMORY_BYTES', pollMs: 'POLL_MS',
  nice: 'NICE', killGraceMs: 'KILL_GRACE_MS' };

// What one heavy job (a seed's setup, dry-run or deploy: install, Vite build, wrangler bundle) holds at its
// peak, measured on the five tools a company sets up first. The slot count only stops jobs admitted together from
// outgrowing memory; a deploy is mostly network, so CPUs set no limit, and admission still waits above the free-memory
// floor. Measured on the set-up host, 10 Dec 2026.
export const JOB_MEMORY_BYTES = 3 * GIB;
export const defaultSlots = (memory = totalmem()) => Math.max(1, Math.floor(memory / JOB_MEMORY_BYTES));

export const jobsDirectory = (env = process.env) => resolve(env.RER_JOBS_DIR ?? join(rerHome(env), 'jobs'));

// Give older child CLIs the effective policy when their queue lives elsewhere.
export function queueEnvironment(config) {
  const env = { RER_JOBS_DIR: config.directory };
  for (const [key, suffix] of Object.entries(names)) env[`RER_JOBS_${suffix}`] = String(config[key]);
  return env;
}

export async function configuration({ env = process.env, ...overrides } = {}) {
  const directory = resolve(overrides.directory ?? jobsDirectory(env));
  let disk = {};
  try {
    const file = await open(resolve(directory, 'config.json'), constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!(await file.stat()).isFile()) throw Error('Job queue config.json must be a regular file.');
      disk = JSON.parse(await file.readFile('utf8'));
    } finally { await file.close(); }
  }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const config = { slots: defaultSlots(), loadThreshold: Infinity,
  minFreeMemoryBytes: 2 * GIB, pollMs: 3000, nice: 15, killGraceMs: 1000, ...disk };
  for (const [key, suffix] of Object.entries(names)) {
    if (env[`RER_JOBS_${suffix}`] !== undefined) config[key] = Number(env[`RER_JOBS_${suffix}`]);
    if (overrides[key] !== undefined) config[key] = overrides[key];
    if (!(Number.isFinite(config[key]) || key === 'loadThreshold' && config[key] === Infinity) || config[key] < 0) throw Error(`Invalid job queue ${key}`);
  }
  if (!Number.isInteger(config.slots) || config.slots < 1 || config.pollMs < 10
    || !Number.isInteger(config.nice) || config.nice > 19) throw Error('Invalid slots, pollMs or nice');
  return { ...config, directory };
}

export function ordered(jobs) {
  return [...jobs].sort((a, b) => priorities[a.priority] - priorities[b.priority] || a.sequence - b.sequence);
}

// Each reason says what is running, what the limit is and how to change it.
export function admissionDetails(running, config, sample) {
  if (running >= config.slots) return { code: 'slots', reason: `all job slots are in use (${running} of ${config.slots}; change slots in ${config.directory}/config.json)` };
  if (!Number.isFinite(sample.load) || !Number.isFinite(sample.availableMemoryBytes))
    return { code: 'resources_unavailable', reason: 'this computer\'s load or available memory could not be read' };
  if (sample.load > config.loadThreshold) return { code: 'load',
    reason: `the 1-minute load is ${sample.load.toFixed(1)} and jobs start at ${config.loadThreshold} or below (change with RER_JOBS_LOAD_THRESHOLD)` };
  if (sample.availableMemoryBytes <= config.minFreeMemoryBytes) return { code: 'free_memory',
    reason: `available memory is at or below the floor (change with RER_JOBS_MIN_FREE_MEMORY_BYTES)` };
  return null;
}

export function admission(running, config, sample) {
  return admissionDetails(running, config, sample)?.reason ?? null;
}
