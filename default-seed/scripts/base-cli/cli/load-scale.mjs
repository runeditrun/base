import { availableParallelism, loadavg } from 'node:os';

// One reading of how busy this computer is, for every wait that a slow machine
// stretches. Idle or lightly loaded, waits keep their base length. At 1.5 loaded
// processes per core or more, each step runs about load-per-core times slower
// than usual, and a wait grows by that factor (the same threshold and wording
// as the launch's progress lines in global/launch/render.mjs).
export function loadScale(load = loadavg()[0], cores = availableParallelism()) {
 const busy = Number.isFinite(load) && load / cores >= 1.5;
 return { busy, load, cores, factor: busy ? load / cores : 1 };
}

export const slowNote = ({ load, cores, factor }) => `This computer is busy (load ${Math.round(load)} on ${cores} cores), so each step runs about ${Math.round(factor)} times slower than usual.`;

export const scaled = (ms, scale = loadScale()) => Math.round(ms * scale.factor);

// The longest a step on this computer is told to take, in minutes: the number the
// launch prints ("Allow up to N minutes") and the budget the waits that follow use.
export const allowedMinutes = (load = loadavg()[0], cores = availableParallelism()) => {
 const scale = loadScale(load, cores);
 return scale.busy ? Math.max(10, Math.ceil(scale.factor * 1.5)) : 10;
};
