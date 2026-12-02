import { placeholders, target } from './smoke-declaration.mjs';

// Runs a validated OPERATIONS.json smoke against one origin. Each step is one request
// through the seed's own routes, as its pages (or a customer's browser, for signed-out
// steps) would send it; a write carries an Idempotency-Key unique to the run and step.
// When a step fails, or `signal` aborts (an interrupted run), the rest are not run, and
// every cleanup step whose records exist runs whatever happened. A create that failed
// after the server may have acted is cleaned up by the id in its answer, or reported
// as possibly created.
export async function runSmokeSteps({ smoke, origin, run, session, signal, fetch = globalThis.fetch, clock = () => performance.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
 const values = { origin, run, test: `TEST rer smoke ${run}`, email: `smoke-${run}@rer.invalid` };
 const steps = [], created = [], removed = [], left = [], records = [];
 let stopped = false, interrupted = false;
 for (const [index, step] of smoke.steps.entries()) {
  if (!stopped && signal?.aborted) interrupted = true;
  if (stopped || signal?.aborted) { steps.push({ name: step.name, ok: false, ran: false, detail: interrupted ? 'not run: the run was interrupted' : 'not run: an earlier step failed' }); stopped = true; continue; }
  const result = await runStep(step, { smoke, values, origin, session, fetch, clock, sleep, signal, key: `rer-smoke-${run}-${index}` });
  steps.push(result);
  if (!result.ok) { stopped = true; interrupted ||= Boolean(signal?.aborted); }
  if (step.record && result.created === 'yes') { created.push(fill(step.record, values)); records.push({ text: fill(step.record, values), names: Object.keys(step.save) }); }
  else if (step.record && result.created === 'maybe') left.push(`possibly created: ${fill(step.record, values).replace(/\s*\{[a-zA-Z0-9]+\}/g, '')} (the answer named no id to remove it by)`);
 }
 const cleanup = [], removals = [], failedRemovals = new Set(), unconfirmed = new Set(), skippedRemovals = [];
 for (const [index, step] of (smoke.cleanup ?? []).entries()) {
  const names = placeholders([step.path, step.body]).filter(name => !BUILT_IN.includes(name));
  // The records this request acts on, as the declaration's validator reads them.
  const acts = () => target(step, item => item in values && !BUILT_IN.includes(item));
  const missing = names.filter(name => !(name in values));
  if (missing.length) {
   const skipped = { name: step.name, ok: true, ran: false, detail: `not run: {${missing.join('}, {')}} was never created` };
   cleanup.push(skipped);
   // A removal that also names a record this run did create: whether that record stays is decided at the end.
   if (step.removes && names.some(name => name in values)) skippedRemovals.push({ result: skipped, names });
   continue;
  }
  // A read-back of a removal that already failed has nothing to confirm; that record is already in left.
  if (!step.removes && names.some(name => failedRemovals.has(name))) { cleanup.push({ name: step.name, ok: false, ran: false, detail: 'not run: the removal it checks failed' }); continue; }
  const result = await runStep(step, { smoke, values, origin, session, fetch, clock, sleep, key: `rer-smoke-${run}-cleanup-${index}` });
  cleanup.push(result);
  if (step.removes) {
   // A removal is credited only with the records its request acts on and its words name:
   // DELETE /api/projects/{project}/tasks/{task} removes the task, never the project.
   const text = fill(step.removes, values), credited = placeholders(step.removes).filter(name => acts().includes(name));
   if (result.ok) { removed.push(text); removals.push({ text, names: credited }); }
   else { left.push(text); for (const name of credited) failedRemovals.add(name); }
  } else if (!result.ok) {
   // A read-back that fails leaves the removal it checks unconfirmed. Work the seed still had to
   // do for it may stop once rer's account closes; the owner can finish it on the record itself.
   for (const removal of removals.filter(item => item.names.some(name => acts().includes(name)) && removed.includes(item.text))) {
    removed.splice(removed.indexOf(removal.text), 1);
    for (const name of removal.names) unconfirmed.add(name);
    left.push(`${removal.text} (its removal was not confirmed by "${step.name}"; anything the seed still had to do for it may stop when rer's smoke account closes, and an owner can finish it on that record)`);
   }
  }
 }
 // Every record this run created is either removed (by a removal that still stands) or in left,
 // decided by its saved names: a failed or unconfirmed removal already put its own line in left.
 const covered = new Set(removals.filter(item => removed.includes(item.text)).flatMap(item => item.names));
 for (const record of records) {
  if (record.names.every(name => covered.has(name)) || record.names.some(name => failedRemovals.has(name) || unconfirmed.has(name))) continue;
  left.push(`${record.text} (no cleanup step removed it)`);
  for (const skipped of skippedRemovals.filter(item => item.names.some(name => record.names.includes(name)))) Object.assign(skipped.result, { ok: false, detail: `${skipped.result.detail}, so ${record.text} it would also remove stays` });
 }
 return { ok: !stopped && !interrupted && cleanup.every(step => step.ok) && !left.length, steps, cleanup, created, removed, left, ...(interrupted ? { interrupted } : {}), test: values.test, email: values.email };
}

async function runStep(step, { smoke, values, origin, session, fetch, clock, sleep, signal, key }) {
 const started = clock(), deadline = started + (step.retry?.seconds ?? 0) * 1000;
 const as = step.as ?? smoke.as, path = fill(step.path, values, encodeURIComponent);
 const url = new URL(path, origin);
 const base = { name: step.name, request: `${step.method} ${url.pathname}`, as };
 // The request goes exactly where the declaration says: no other origin, no dot segments resolved away.
 if (url.origin !== origin || url.pathname + url.search !== path) return { ...base, ok: false, ran: false, seconds: 0, detail: `the filled path ${JSON.stringify(path.slice(0, 120))} is not a plain path on the deployed origin` };
 if (as === 'signed-in' && !session?.cookie) return { ...base, ok: false, ran: false, seconds: 0, detail: 'no signed-in session to send it with' };
 let attempts = 0, outcome;
 while (true) {
  attempts++;
  outcome = await attempt(step, { url, origin, as, session, values, fetch, signal, key });
  // A refusal that asking again cannot change (a 4xx other than not-yet-there or busy) ends the step at once.
  if (outcome.ok || clock() + 2000 > deadline || final(outcome.status) || signal?.aborted) break;
  await sleep(2000);
 }
 const savedIds = Object.keys(step.save ?? {});
 let created;
 if (savedIds.length) {
  // A create that may have acted (any answer but a refusal, or none) is cleaned up by the id it named.
  const acted = outcome.ok || outcome.status === null || outcome.status < 400 || outcome.status >= 500;
  const ids = savedIds.every(name => name in outcome.saved) ? outcome.saved : null;
  if (ids && acted) for (const name of savedIds) values[name] = ids[name];
  created = ids && acted ? 'yes' : acted ? 'maybe' : 'no';
 }
 return { ...base, ok: outcome.ok, ran: true, status: outcome.status, seconds: round((clock() - started) / 1000), ...(attempts > 1 ? { attempts } : {}), ...(created ? { created } : {}), detail: outcome.detail };
}

async function attempt(step, { url, origin, as, session, values, fetch, signal, key }) {
 const headers = { accept: 'application/json, text/html;q=0.9', 'cache-control': 'no-cache' };
 // A write carries the headers the app's own page sends from its origin, and a key that makes a repeat harmless.
 if (!['GET', 'HEAD'].includes(step.method)) Object.assign(headers, { origin, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', 'idempotency-key': key });
 if (step.body !== undefined) headers['content-type'] = 'application/json';
 if (as === 'signed-in') headers.cookie = session.cookie;
 const timeout = AbortSignal.timeout(60000);
 let response;
 try {
  response = await fetch(url, { method: step.method, redirect: 'manual', headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
   ...(step.body === undefined ? {} : { body: JSON.stringify(fillValue(step.body, values)) }) });
 } catch (error) {
  return { ok: false, status: null, saved: {}, detail: `no answer (${signal?.aborted ? 'the run was interrupted' : error?.name === 'TimeoutError' ? 'timed out after 60 s' : 'network failure'})` };
 }
 const text = await capped(response);
 let json;
 try { json = JSON.parse(text); } catch { json = undefined; }
 const saved = {};
 let unsaved;
 for (const [name, pointer] of Object.entries(step.save ?? {})) {
  const value = read(json, pointer);
  if (!usableId(value)) { unsaved ??= `the answer has no usable id at ${pointer} to save as {${name}}`; continue; }
  saved[name] = value;
 }
 const expected = step.expect?.status === undefined ? null : [step.expect.status].flat();
 const said = words(json, text);
 const failed = detail => ({ ok: false, status: response.status, saved, detail });
 if (expected ? !expected.includes(response.status) : response.status < 200 || response.status > 299) return failed(`answered HTTP ${response.status}, expected ${expected ? expected.join(' or ') : 'a 2xx'}${said ? `: ${said}` : ''}`);
 for (const [pointer, want] of Object.entries(step.expect?.json ?? {})) {
  const got = read(json, pointer), target = fillValue(want, values);
  if (got === undefined || (target !== '*' && JSON.stringify(got) !== JSON.stringify(target))) return failed(`${pointer} is ${got === undefined ? 'missing' : JSON.stringify(got).slice(0, 120)}, expected ${target === '*' ? 'a value' : JSON.stringify(target).slice(0, 120)}`);
 }
 if (step.expect?.text !== undefined && !text.includes(fill(step.expect.text, values))) return failed(`the answer does not contain "${fill(step.expect.text, values).slice(0, 120)}"`);
 if (unsaved) return failed(unsaved);
 return { ok: true, status: response.status, saved, detail: `HTTP ${response.status}${Object.keys(saved).length ? `, saved ${Object.entries(saved).map(([name, value]) => `${name}=${String(value).slice(0, 80)}`).join(', ')}` : ''}` };
}

const BUILT_IN = ['origin', 'run', 'test', 'email'];
const round = value => Math.round(value * 100) / 100;
const final = status => status >= 400 && status < 500 && ![404, 408, 409, 423, 425, 429].includes(status);
// An id goes into a path: never empty, never a dot segment that would resolve to another path.
const usableId = value => (typeof value === 'string' || typeof value === 'number') && String(value).length > 0 && String(value).length <= 512 && !['.', '..'].includes(String(value));
// A string that is exactly one saved placeholder keeps the saved value's type (a numeric id stays a number).
function fillValue(value, values) {
 if (typeof value === 'string') { const whole = /^\{([a-zA-Z0-9]+)\}$/.exec(value); return whole && whole[1] in values ? values[whole[1]] : fill(value, values); }
 if (Array.isArray(value)) return value.map(item => fillValue(item, values));
 if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillValue(item, values)]));
 return value;
}
const fill = (text, values, encode = String) => text.replace(/\{([a-zA-Z0-9]+)\}/g, (match, name) => name in values ? (name === 'origin' ? values.origin : encode(String(values[name]))) : match);
function read(json, pointer) {
 let value = json;
 for (const part of pointer.slice(1).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))) {
  if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
  value = value[part];
 }
 return value;
}
// The tool's own words for a refusal: a JSON error/message, else an HTML title.
function words(json, text) {
 const said = json && typeof json === 'object' ? ['error', 'message', 'code'].map(key => json[key]).filter(value => typeof value === 'string').join(' · ') : (/<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1] ?? text);
 return said.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}
async function capped(response) {
 const reader = response.body?.getReader(), chunks = [];
 let size = 0;
 try {
  while (reader && size < 1024 * 1024) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); size += value.byteLength; }
 } catch { /* what arrived is still the answer */ }
 finally { reader?.cancel().catch(() => {}); }
 return new TextDecoder().decode(Buffer.concat(chunks));
}
