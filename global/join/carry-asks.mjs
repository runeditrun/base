// A tool that lets its Business ask and not enter can have its waiting requests on the owner's Today, in the tool's own words. The Business
// cannot fetch them, so the helper on the owner's computer brings them, and takes the owner's signed answer back. The helper does this
// itself: no agent, file or log line ever holds the words, an answer or the key.
import { setTimeout as delay } from 'node:timers/promises';
import { Api } from '../../cli/business/api.mjs';
import { ownKeyFor } from './own-key.mjs';

const everyMs = 30_000, replyMs = 15_000, readBytes = 512 * 1024, mostAsks = 50;
const route = '/api/business/executors/self/asks';
const isId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,399}$/.test(value);
const isCode = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(value);
function isOrigin(value) {
 try { const url = new URL(value); return url.origin === value && url.protocol === 'https:'; } catch { return false; }
}

async function boundedJson(response) {
 const chunks = [];
 let size = 0;
 for await (const chunk of response.body ?? []) {
  if ((size += chunk.byteLength) > readBytes) throw Error('too long');
  chunks.push(chunk);
 }
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** The tool's own answer, or null where there is none: not reached, or nothing the tool itself said. */
async function askTool(origin, path, key, signal, body) {
 try {
  const response = await fetch(origin + path, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(replyMs)]),
   headers: { authorization: `Bearer ${key}`, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
  const said = await boundedJson(response);
  if (response.status === 200 && said?.v === 1) return { said };
  if ([400, 401, 403].includes(response.status) && isCode(said?.code)) return { refused: said.code };
 } catch { /* Nothing is known, so nothing changes: the next round asks again. */ }
 return null;
}

/** One tool, once: the owner's answers first, so the read after them no longer holds what they settled. Returns what is in the way, or null. */
async function carryOne({ api, folder, signal }, { installation_id, origin, answers, reads }) {
 let key;
 try { key = await ownKeyFor(folder, origin); } catch (error) { return error.message; }
 if (!key) return 'no key is saved for it here; make one that may look, work and ask, and save it with pack/own-key';
 let wrong = null;
 const tell = (path, body) => api.post(path, { installation_id, ...body }, { signal }).catch(error => {
  wrong = `the Business did not take it (${isCode(error.code) ? error.code : error.status ?? 'no reply'})`;
 });
 for (const { approval, signed } of answers) {
  const answer = await askTool(origin, '/api/rer/asks/answer', key, signal, { signed });
  if (answer?.refused) {
   wrong = `it refused an answer (${answer.refused})`;
   await tell(route + '/result', { approval, refused: answer.refused });
  } else if (answer?.said.approval === approval) await tell(route + '/result', { result: answer.said });
  else wrong = 'it did not say what became of an answer';
 }
 if (!reads) return wrong;
 const read = await askTool(origin, '/api/rer/asks', key, signal);
 if (!read) return 'it did not say what waits';
 if (read.refused) return `it refused the key kept for it (${read.refused}); the key must be one that may look, work and ask`;
 if (read.said.installation !== installation_id || !Array.isArray(read.said.asks) || read.said.asks.length > mostAsks) return 'it is not the tool the Business is linked to';
 await tell(route, { read: read.said });
 return wrong;
}

/** Every tool of one company, once. */
export async function carryRound(company, told = new Map()) {
 const given = await company.api.get(route, { signal: company.signal });
 if (given?.v !== 1 || !Array.isArray(given.tools) || !Array.isArray(given.answers)) return;
 const tools = new Map();
 for (const [list, answer] of [[given.answers, true], [given.tools, false]]) for (const row of list) {
  if (!isId(row?.installation_id) || !isOrigin(row.origin) || answer && (!isId(row.approval) || typeof row.signed !== 'string')) continue;
  const name = row.installation_id + ' ' + row.origin, tool = tools.get(name) ?? { installation_id: row.installation_id, origin: row.origin, answers: [], reads: false };
  if (answer) tool.answers.push(row); else tool.reads = true;
  tools.set(name, tool);
 }
 await Promise.all([...tools].map(async ([name, tool]) => {
  const wrong = await carryOne(company, tool);
  if (wrong !== (told.get(name) ?? null) && !company.signal.aborted) console.error(`Waiting requests of ${new URL(tool.origin).host}: ${wrong ?? 'carried again'}.`);
  told.set(name, wrong);
 }));
 for (const name of told.keys()) if (!tools.has(name)) told.delete(name);
}

/** Goes on until `signal`. One company's credential and the keys in its own folder, and never another's. It keeps no process alive and
 * leaves a refused credential to the helper, which ends the pairing. */
export async function carryAsks({ state, credential, signal }) {
 const company = { api: new Api(state.origin, credential), folder: state.workingFolder, signal }, told = new Map();
 while (!signal.aborted) {
  const next = Date.now() + everyMs;
  await carryRound(company, told).catch(() => { /* The Business gives the same again at the next round. */ });
  await delay(Math.max(0, next - Date.now()), undefined, { ref: false, signal }).catch(() => {});
 }
}
