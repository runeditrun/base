import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// What to tell an agent when rer refuses a resource it cannot show it made. The refusal never says to remove the
// resource: it may be the company's live tool. When the environment's standard deploy record (<home>/.rer/deploy/<env>.json)
// names the resource as created by rer, the resource is the caller's own and the refusal says so.

export const collisionCodes = ['resource-name-collision', 'unrecorded-resource'];

/** The standard record's path under a rer home. */
export const standardRecord = (home, environment) => join(home, '.rer', 'deploy', `${environment}.json`);

/** The home a hook's own state path sits in: the folder holding its `.rer` directory. */
export function homeOfState(statePath) {
  const at = String(statePath ?? '').lastIndexOf('/.rer/');
  return at > 0 ? statePath.slice(0, at) : undefined;
}

// `kind:name` as the record spells it: created entries only (a pending one is not proof of anything made).
function names(record, resource) {
  const [kind, name] = String(resource).split(/:(.*)/s);
  const owned = record.owned ?? {};
  if (kind === 'worker') return owned.worker?.status === 'created' && record.worker === name || owned.publicWorker?.status === 'created' && owned.publicWorker.name === name;
  return owned[kind]?.[name]?.status === 'created';
}

async function readRecord(path, environment) {
  let record;
  try { record = JSON.parse(await readFile(path, 'utf8')); } catch { return undefined; }
  return record?.kind === 'rer-deploy-owner-state' && record.environment === environment ? record : undefined;
}

// The resources a record shows rer creating, as `kind:name`.
function made(record) {
  const owned = record.owned ?? {};
  return [...(owned.worker?.status === 'created' ? [`worker:${record.worker}`] : []), ...(owned.publicWorker?.status === 'created' ? [`worker:${owned.publicWorker.name}`] : []),
    ...['d1', 'r2', 'kv', 'queues'].flatMap(kind => Object.entries(owned[kind] ?? {}).filter(([, entry]) => entry?.status === 'created').map(([name]) => `${kind}:${name}`))];
}

/** One short paragraph for a collision refusal on `resource` (`kind:name`, or none when the refusal did not name it).
 * Looks for the standard record under each home. */
export async function collisionAdvice({ resource, environment, homes }) {
  for (const home of new Set(homes.filter(Boolean))) {
    const path = standardRecord(home, environment);
    const record = await readRecord(path, environment);
    if (!record) continue;
    if (resource === undefined && made(record).length) return `${path} records rer creating ${made(record).join(', ')}. The refusal did not name the resource it met, but it is most likely one of these, and they are yours: the tool's deploy hook did not find that record. Do not remove any of them: removing one deletes what the tool runs on. Point the hook at that record or update the tool, then run the deploy again.`;
    if (resource !== undefined && names(record, resource)) return `${resource} is yours: ${path} records rer creating it. The tool's deploy hook did not find that record. Do not remove it: removing it deletes what the tool runs on. Point the hook at that record or update the tool, then run the deploy again.`;
  }
  return `No record shows rer creating ${resource ?? 'the resource it met'} (looked in .rer/deploy/${environment}.json), so it may belong to another checkout, another person or another tool. rer changed nothing and will not adopt it. Do not remove it. Stop here and find out whose it is.`;
}
