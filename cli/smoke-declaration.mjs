import { RerError } from './errors.mjs';

// A seed's core-job smoke, declared in OPERATIONS.json under smoke (beside the
// health path it already declares there):
//   { "job": "plain words", "as": "signed-in" | "signed-out",
// signed-in runs as rer smoke's own admin account (smoke@rer.invalid, never the owner),
//     "steps": [STEP...], "cleanup": [STEP...] }
// STEP: { name, method, path, body?, as?, expect?: { status?, json?, text? },
//         save?: { NAME: "/json/pointer" }, record?, removes?, retry?: { seconds } }
// Strings may carry {origin}, {run}, {test} (the TEST mark), {email} (a reserved
// address no one receives) and every name a step saves.
// The data rules are checked here, before any request:
// - every write acts only on this run's TEST records: a step that writes either creates
//   one (POST or PUT with save + record + the TEST mark {test}) or names a saved id as a
//   whole path segment under the path that created it, and every cleanup write does too;
//   a removal is a write. These check a declaration's shape, not what a route means;
// - every saved name is removed by its own cleanup step: one whose removes words name exactly
//   that id, whose request carries it, and which carries no other saved id but the records in
//   the path that created it (a later cleanup step may read the removal back);
// - nothing writes under /auth/: the smoke account never manages people or sign-in;
// - only reads are asked again (retry): a repeated write could create a second record;
// - no literal email address: {email} is the only address a step can write.
export const SMOKE_AS = ['signed-in', 'signed-out'];
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const BUILT_IN = ['origin', 'run', 'test', 'email'];
const STEP_KEYS = ['name', 'method', 'path', 'body', 'as', 'expect', 'save', 'record', 'removes', 'retry'];
const NAME = /^[a-z][a-zA-Z0-9]{0,31}$/;
const usableName = name => NAME.test(name) && !(name in Object.prototype);

const invalid = message => new RerError('invalid_smoke_declaration', `OPERATIONS.json smoke: ${message}`, 1);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// The one record a removal is credited with: the single saved id its removes words name.
// The declaration is refused unless that id is in the request and every other saved id the
// request carries is a record in the path that created it (removing a task never counts as removing
// its project, and undoing a link never counts as removing either record).
export const removalTarget = (step, isSaved) => placeholders(step.removes).filter(isSaved)[0];
// The saved ids a record was created under: those in its create step's path, transitively. An id its
// create's body carries (a tag, an assignee) is a link, not a parent.
const under = (name, steps, seen = new Set()) => {
 const create = steps.find(item => item.save && Object.hasOwn(item.save, name));
 for (const parent of create ? placeholders(create.path.split('?')[0]) : []) if (parent !== name && !seen.has(parent)) { seen.add(parent); under(parent, steps, seen); }
 return seen;
};
export const placeholders = value => typeof value === 'string' ? [...value.matchAll(/\{([a-zA-Z0-9]+)\}/g)].map(match => match[1])
 : Array.isArray(value) ? value.flatMap(placeholders) : isObject(value) ? Object.values(value).flatMap(placeholders) : [];
const strings = value => typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(strings) : isObject(value) ? [...Object.keys(value), ...Object.values(value).flatMap(strings)] : [];

/** The seed's declaration from its loaded OPERATIONS.json, or undefined when it declares none. Invalid declarations refuse. */
export const smokeDeclaration = descriptor => descriptor?.smoke === undefined ? undefined : validateSmoke(descriptor.smoke);

export function validateSmoke(smoke) {
 if (!isObject(smoke) || Object.keys(smoke).some(key => !['job', 'as', 'steps', 'cleanup'].includes(key))) throw invalid('takes only job, as, steps and cleanup.');
 if (typeof smoke.job !== 'string' || !smoke.job.trim() || smoke.job.length > 300) throw invalid('job says in plain words what the smoke proves (at most 300 characters).');
 if (!SMOKE_AS.includes(smoke.as)) throw invalid(`as is ${SMOKE_AS.join(' or ')}.`);
 for (const list of ['steps', 'cleanup']) if (smoke[list] !== undefined && (!Array.isArray(smoke[list]) || smoke[list].length > 12)) throw invalid(`${list} is a list of at most 12 steps.`);
 const steps = smoke.steps ?? [], cleanup = smoke.cleanup ?? [];
 if (!steps.length) throw invalid('steps lists at least one request.');
 const saved = new Set();
 const write = step => !['GET', 'HEAD'].includes(step.method);
 // A saved id counts only as a whole path segment before any query (/api/items/{item}, not ?ref={item}),
 // under the path of the step that created it (/api/items -> /api/items/{item}/...).
 const savedAt = new Map();
 const ownRecord = step => [...saved].some(name => {
  const path = step.path.split('?')[0], at = path.indexOf(`/{${name}}`);
  return new RegExp(`(?:^|/)\\{${name}\\}(?:/|$)`).test(path) && at >= 0 && `${path.slice(0, at)}/`.startsWith(`${savedAt.get(name).replace(/\/$/, '')}/`);
 });
 for (const [index, step] of steps.entries()) {
  checkStep(step, `steps[${index}]`, saved);
  if (write(step) && !step.save && !ownRecord(step)) throw invalid(`steps[${index}] writes without creating a TEST record (save, record, {test}) or naming one this run saved in its path.`);
  if (step.removes !== undefined) throw invalid(`steps[${index}] cannot remove records; removals belong in cleanup.`);
  if (step.save && !['POST', 'PUT'].includes(step.method)) throw invalid(`steps[${index}] saves an id, so it creates a record: its method is POST or PUT.`);
  if (step.save) {
   if (typeof step.record !== 'string' || !step.record.trim()) throw invalid(`steps[${index}] saves ${Object.keys(step.save).join(', ')}, so it names the record it creates (record).`);
   if (!placeholders(step.body).includes('test') && !placeholders(step.path).includes('test')) throw invalid(`steps[${index}] creates a record, so it writes the TEST mark {test} into it.`);
   for (const name of Object.keys(step.save)) { saved.add(name); savedAt.set(name, step.path.split('?')[0]); }
  } else if (step.record !== undefined) throw invalid(`steps[${index}] names a record but saves no id to remove it by.`);
 }
 for (const [index, step] of cleanup.entries()) {
  checkStep(step, `cleanup[${index}]`, saved);
  if (step.save !== undefined || step.record !== undefined) throw invalid(`cleanup[${index}] removes records; it creates none.`);
  if (write(step) && !ownRecord(step)) throw invalid(`cleanup[${index}] writes without naming a TEST record this run saved in its path.`);
  if (step.removes !== undefined && (typeof step.removes !== 'string' || !step.removes.trim())) throw invalid(`cleanup[${index}] removes says in plain words what it removes.`);
  if (step.removes !== undefined && !write(step)) throw invalid(`cleanup[${index}] says it removes a record but only reads; a removal is a write such as DELETE or POST.`);
 }
 const retries = [...steps, ...cleanup].reduce((total, step) => total + (step.retry?.seconds ?? 0), 0);
 if (retries > 480) throw invalid(`its reads may be asked again for ${retries} s in all; keep it to 480 s, so a run stays well inside the 30 minutes another run waits before taking its account over.`);
 for (const [index, step] of cleanup.entries()) {
  if (!step.removes) continue;
  const named = [...new Set(placeholders(step.removes).filter(name => saved.has(name)))], carried = placeholders([step.path, step.body]).filter(name => saved.has(name));
  if (named.length !== 1) throw invalid(`cleanup[${index}] removes names ${named.length ? named.map(name => `{${name}}`).join(' and ') : 'no saved id'}; a removal names exactly the one TEST record it removes, such as "TEST item {item}".`);
  if (!carried.includes(named[0])) throw invalid(`cleanup[${index}] says it removes {${named[0]}} but its request does not carry {${named[0]}}.`);
  // A removal carries only the record it removes and the records in the path that created it:
  // an untag or unlink (DELETE /api/items/{item}/tags/{tag}) is never the item's removal.
  const above = under(named[0], steps), other = carried.filter(name => name !== named[0] && !above.has(name));
  if (other.length) throw invalid(`cleanup[${index}] says it removes {${named[0]}} but its request also carries {${other[0]}}, which {${named[0]}} was not created under: a removal carries only the record it removes and the records in the path that created it. A request that undoes a link between records is a cleanup step without removes.`);
 }
 for (const name of saved) if (!cleanup.some(step => step.removes && removalTarget(step, item => saved.has(item)) === name)) throw invalid(`{${name}} is saved by a step but no cleanup step removes it: add a cleanup step whose request removes that record and whose removes names it, such as "TEST item {${name}}".`);
 return smoke;
}

function checkStep(step, where, saved) {
 if (!isObject(step) || Object.keys(step).some(key => !STEP_KEYS.includes(key))) throw invalid(`${where} takes only ${STEP_KEYS.join(', ')}.`);
 if (typeof step.name !== 'string' || !step.name.trim() || step.name.length > 120) throw invalid(`${where} has a name of at most 120 characters.`);
 if (!METHODS.includes(step.method)) throw invalid(`${where} method is one of ${METHODS.join(', ')}.`);
 if (typeof step.path !== 'string' || !step.path.startsWith('/') || step.path.startsWith('//') || step.path.length > 2048 || /[\\\s#]/.test(step.path) || /(?:^|\/)\.{1,2}(?:[/?]|$)|%/.test(step.path)) throw invalid(`${where} path is a plain same-origin path such as /api/items, without dot segments or percent-encoding (rer encodes saved ids itself).`);
 if (step.as !== undefined && !SMOKE_AS.includes(step.as)) throw invalid(`${where} as is ${SMOKE_AS.join(' or ')}.`);
 if (!['GET', 'HEAD'].includes(step.method) && /^\/auth(?:\/|$)/i.test(step.path)) throw invalid(`${where} writes under /auth/; the smoke account never manages people or sign-in.`);
 if (step.retry !== undefined && !['GET', 'HEAD'].includes(step.method)) throw invalid(`${where} retries a write; only reads are asked again, since a repeated write could create a second record.`);
 if (step.body !== undefined && (['GET', 'HEAD'].includes(step.method) || !isObject(step.body) && !Array.isArray(step.body))) throw invalid(`${where} body is a JSON object or list, and only on a request that writes.`);
 if (step.body !== undefined && JSON.stringify(step.body).length > 16384) throw invalid(`${where} body is at most 16 KiB.`);
 if (strings([step.path, step.body]).some(value => /[^\s"'<>{}@]+@[^\s"'<>{}@]+\.[a-z]{2,}/i.test(value))) throw invalid(`${where} writes a literal email address; use {email}, a reserved address no one receives.`);
 const own = Object.keys(isObject(step.save) ? step.save : {});
 const unknown = [...placeholders([step.path, step.body, step.removes, step.expect]), ...placeholders(step.record).filter(name => !own.includes(name))].filter(name => !BUILT_IN.includes(name) && !saved.has(name));
 if (unknown.length) throw invalid(`${where} uses {${unknown[0]}} before any step saves it.`);
 if (step.expect !== undefined) {
  const { status, json, text, ...rest } = isObject(step.expect) ? step.expect : { bad: true };
  if (Object.keys(rest).length) throw invalid(`${where} expect takes status, json and text.`);
  const codes = status === undefined ? [] : Array.isArray(status) ? status : [status];
  if (!codes.every(code => Number.isInteger(code) && code >= 100 && code <= 599)) throw invalid(`${where} expect.status is an HTTP status or a list of them.`);
  if (json !== undefined && (!isObject(json) || Object.keys(json).some(pointer => !pointer.startsWith('/')))) throw invalid(`${where} expect.json maps JSON pointers (/a/0/b) to the value expected there, or "*" for any value.`);
  if (text !== undefined && (typeof text !== 'string' || !text)) throw invalid(`${where} expect.text is text the answer must contain.`);
 }
 if (step.save !== undefined && (!isObject(step.save) || !Object.keys(step.save).length || Object.entries(step.save).some(([name, pointer]) => !usableName(name) || BUILT_IN.includes(name) || saved.has(name) || typeof pointer !== 'string' || !pointer.startsWith('/')))) throw invalid(`${where} save maps new names (letters and digits) to JSON pointers in the answer.`);
 if (step.retry !== undefined && (!isObject(step.retry) || Object.keys(step.retry).join() !== 'seconds' || !Number.isInteger(step.retry.seconds) || step.retry.seconds < 1 || step.retry.seconds > 300)) throw invalid(`${where} retry is { "seconds": 1 to 300 }: the read is asked again until it passes or the time is up.`);
}
