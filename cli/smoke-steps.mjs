import { placeholders } from './smoke-declaration.mjs';

// Runs a validated deploy.smoke against one origin. Each step is one request
// through the seed's own routes, as its pages (or a customer's browser, for
// signed-out steps) would send it. When a step fails the rest are not run, and
// every cleanup step whose records were created runs whatever happened.
export async function runSmokeSteps({ smoke, origin, run, session, fetch = globalThis.fetch, clock = () => performance.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
 const values = { origin, run, test: `TEST rer smoke ${run}`, email: `smoke-${run}@rer.invalid` };
 const steps = [], created = [], removed = [], left = [];
 let failed = false;
 for (const step of smoke.steps) {
  if (failed) { steps.push({ name: step.name, ok: false, ran: false, detail: 'not run: an earlier step failed' }); continue; }
  const result = await runStep(step, { smoke, values, origin, session, fetch, clock, sleep });
  steps.push(result);
  if (!result.ok) { failed = true; continue; }
  if (step.record) created.push(fill(step.record, values));
 }
 const cleanup = [];
 for (const step of smoke.cleanup ?? []) {
  const missing = placeholders([step.path, step.body]).filter(name => !(name in values));
  if (missing.length) { cleanup.push({ name: step.name, ok: true, ran: false, detail: `not run: nothing to remove ({${missing.join('}, {')}} was never created)` }); continue; }
  const result = await runStep(step, { smoke, values, origin, session, fetch, clock, sleep });
  cleanup.push(result);
  if (step.removes) (result.ok ? removed : left).push(fill(step.removes, values));
  else if (!result.ok) left.push(`unconfirmed: ${step.name}`);
 }
 return { ok: !failed && cleanup.every(step => step.ok), steps, cleanup, created, removed, left, test: values.test, email: values.email };
}

async function runStep(step, { smoke, values, origin, session, fetch, clock, sleep }) {
 const started = clock(), deadline = started + (step.retry?.seconds ?? 0) * 1000;
 const as = step.as ?? smoke.as, path = fill(step.path, values, encodeURIComponent);
 const url = new URL(path, origin);
 const base = { name: step.name, request: `${step.method} ${url.pathname}`, as };
 if (url.origin !== origin) return { ...base, ok: false, ran: false, seconds: 0, detail: 'the path left the deployed origin' };
 if (as === 'signed-in' && !session?.cookie) return { ...base, ok: false, ran: false, seconds: 0, detail: 'no signed-in session to send it with' };
 let attempts = 0, outcome;
 while (true) {
  attempts++;
  outcome = await attempt(step, { url, origin, as, session, values, fetch });
  // A refusal that asking again cannot change (a 4xx other than not-yet-there or busy) ends the step at once.
  if (outcome.ok || clock() + 2000 > deadline || final(outcome.status)) break;
  await sleep(2000);
 }
 if (outcome.ok) for (const [name, pointer] of Object.entries(step.save ?? {})) values[name] = outcome.saved[name];
 return { ...base, ok: outcome.ok, ran: true, status: outcome.status, seconds: round((clock() - started) / 1000), ...(attempts > 1 ? { attempts } : {}), detail: outcome.detail };
}

async function attempt(step, { url, origin, as, session, values, fetch }) {
 const headers = { accept: 'application/json, text/html;q=0.9', 'cache-control': 'no-cache' };
 // A write carries the headers the app's own page sends from its origin.
 if (!['GET', 'HEAD'].includes(step.method)) Object.assign(headers, { origin, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' });
 if (step.body !== undefined) headers['content-type'] = 'application/json';
 if (as === 'signed-in') headers.cookie = session.cookie;
 let response;
 try {
  response = await fetch(url, { method: step.method, redirect: 'manual', headers, signal: AbortSignal.timeout(15000),
   ...(step.body === undefined ? {} : { body: JSON.stringify(fillValue(step.body, values)) }) });
 } catch (error) {
  return { ok: false, status: null, detail: `no answer (${error?.name === 'TimeoutError' ? 'timed out after 15 s' : 'network failure'})` };
 }
 const text = await capped(response);
 let json;
 try { json = JSON.parse(text); } catch { json = undefined; }
 const expected = step.expect?.status === undefined ? null : [step.expect.status].flat();
 const said = words(json, text);
 if (expected ? !expected.includes(response.status) : response.status < 200 || response.status > 299) return { ok: false, status: response.status, detail: `answered HTTP ${response.status}, expected ${expected ? expected.join(' or ') : 'a 2xx'}${said ? `: ${said}` : ''}` };
 for (const [pointer, want] of Object.entries(step.expect?.json ?? {})) {
  const got = read(json, pointer), target = fillValue(want, values);
  if (got === undefined || (target !== '*' && JSON.stringify(got) !== JSON.stringify(target))) return { ok: false, status: response.status, detail: `${pointer} is ${got === undefined ? 'missing' : JSON.stringify(got).slice(0, 120)}, expected ${target === '*' ? 'a value' : JSON.stringify(target).slice(0, 120)}` };
 }
 if (step.expect?.text !== undefined && !text.includes(fill(step.expect.text, values))) return { ok: false, status: response.status, detail: `the answer does not contain "${fill(step.expect.text, values).slice(0, 120)}"` };
 const saved = {};
 for (const [name, pointer] of Object.entries(step.save ?? {})) {
  const value = read(json, pointer);
  if (typeof value !== 'string' && typeof value !== 'number' || String(value).length > 512) return { ok: false, status: response.status, detail: `the answer has no id at ${pointer} to save as {${name}}` };
  saved[name] = value;
 }
 return { ok: true, status: response.status, saved, detail: `HTTP ${response.status}${Object.keys(saved).length ? `, saved ${Object.entries(saved).map(([name, value]) => `${name}=${String(value).slice(0, 80)}`).join(', ')}` : ''}` };
}

const round = value => Math.round(value * 100) / 100;
const final = status => status >= 400 && status < 500 && ![404, 408, 409, 423, 425, 429].includes(status);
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
