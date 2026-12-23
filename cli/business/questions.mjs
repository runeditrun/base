import { rerInvocation } from '../shared.mjs';
import { randomUUID } from 'node:crypto';
import { ApiError, identifier } from './api.mjs';
import { sensitive } from './detector.mjs';
import { paired, revokedByServer, revokedText } from './local-commands.mjs';
import { applyChoices } from './choices.mjs';
import { businessCommand } from './invocation.mjs';
import { refusalView, toolRefusal, serverSaid } from './refusal.mjs';
import { mcpTokenCache } from './mcp-token-cache.mjs';
import { beforeTool, checkedResponse } from './mcp-response.mjs';
import { unconfirmed } from './errors.mjs';

const protocolVersion = '2025-11-25';
const headers = { Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': protocolVersion };
export const classifications = ['uses', 'sells', 'both', 'product-dependency'];

/** One MCP session on the Business server. The returned function calls a tool and returns its structuredContent (it throws when
 * the tool refuses); `.call` returns the raw tool result, `.exchange` the raw JSON-RPC response for any method, `.initialized` the
 * server's initialize result. Refresh the cached bearer before expiry and once on a complete 401. */
export async function mcpClient(api, state, { taskId, signal, sessionOnly = false } = {}) {
 const cache = mcpTokenCache(api, state, taskId, sessionOnly);
 let sequence = 0;
 async function post(body, retryUnauthorized) {
  const send = async token => {
   try { return await api.post('/api/business/mcp', body, { token, signal, headers }); }
   catch (error) {
    // Attribute only this send. A failed mint or 401 refresh is a separate request.
    if (body.method === 'tools/call' && error instanceof ApiError && error.responseComplete) error.callTool = body.params?.name;
    if (error.status === 401) await cache.drop(token);
    throw error;
   }
  };
  const token = await cache.get(signal).catch(error => { throw beforeTool(error, 'Authorization failed before the tool call.'); });
  try { return await send(token); }
  catch (error) {
   if (!retryUnauthorized || !(error instanceof ApiError) || error.status !== 401 || !error.responseComplete) throw error;
  }
  const fresh = await cache.get(signal).catch(error => { throw beforeTool(error, 'Authorization refresh failed after a refusal. The tool was not resent.'); });
  return send(fresh);
 }
 async function exchange(method, params, notification = false, retryUnauthorized = true) {
  const id = ++sequence;
  try {
   const result = await post({ jsonrpc: '2.0', ...(!notification ? { id } : {}), method, params }, retryUnauthorized);
   return notification ? null : checkedResponse(result, id, method);
  } catch (error) {
   if (method === 'initialize' || method === 'notifications/initialized') throw beforeTool(error, 'Initialization failed before the tool call.');
   if (method === 'tools/list') throw beforeTool(error, 'Tool lookup failed before the tool call.');
   throw error;
  }
 }
 async function rpc(method, params, notification = false) {
  const result = await exchange(method, params, notification);
  if (result?.error) throw Error(`Business MCP operation was refused.${serverSaid(refusalView(result.error).sentence)}`);
  return result?.result;
 }
 const initialized = await rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'rer-business', version: '1.0.0' } });
 if (initialized.protocolVersion !== protocolVersion) throw Error('Business MCP protocol revision is unsupported.');
 await rpc('notifications/initialized', {}, true);
 const call = async (name, args = {}, { retryUnauthorized = true } = {}) => {
  const response = await exchange('tools/call', { name, arguments: args }, false, retryUnauthorized);
  if (response.error) throw Object.assign(Error(`Business MCP refused ${name}.${serverSaid(refusalView(response.error).sentence)}`), { definiteRefusal: true });
  if (!response.result.isError && !response.result.structuredContent)
   throw unconfirmed(`Business returned no structured result for ${name}.`);
  return response.result;
 };
 return Object.assign(async (name, args = {}) => {
  const result = await call(name, args);
  if (result.isError) throw Error(`Business task action is unavailable. Use the browser to check its requirements.${serverSaid(toolRefusal(result).message)}`);
  return result.structuredContent;
 }, { call, exchange, initialized });
}

export async function nextQuestions(api, state, signal) {
 const tool = await mcpClient(api, state, { signal });
 const result = await tool('next_question');
 if (!Array.isArray(result.tasks)) throw Error('Business server returned invalid task summaries.');
 return result.tasks;
}
export const ownerLink = state => `${state.origin}/business/${encodeURIComponent(identifier(state.businessId))}`;

// What this computer is waiting for, in the owner's terms. Until its own
// folder scan has finished, that is the owner's scan permission for the folder
// connect ran in; afterwards it is the owner's next step in the browser.
export function waitingFor(state) {
 if (state.localScan?.state === 'failed') return `This computer's scan failed. Retry the scan on Your tools: ${ownerLink(state)}/tools`;
 if (state.localScan?.state === 'done') return `Waiting for the next task. Check the current Business plan: ${ownerLink(state)}`;
 if (!state.discovered) {
  if (state.localScan?.allowed) return `Waiting for this computer's allowed scan to run. Check its progress on Your tools: ${ownerLink(state)}/tools`;
  const folder = state.workingFolder ?? process.cwd();
  return `This pairing has no scan permission for ${folder} (names only). Check its Business settings: ${ownerLink(state)}/tools`;
 }
 return `Waiting for the next task. Check the current Business plan: ${ownerLink(state)}`;
}
const runWork = { 'discover.local': "this computer's names-only scan of the folders the owner allowed" };
// A Move in step: the seed's own Move in page does the import; this computer's agent only brings the old tool's export to it.
const moveInStep = task => task.kind === 'move.in' && task.runner === 'executor' && ['ready', 'leased'].includes(task.state);
const agentQuestion = task => ['classify.row', 'signup.profile'].includes(task.kind) && task.runner === 'executor' && ['ready', 'leased'].includes(task.state);
const known = new Set(['discover.local', 'classify.row', 'move.in', 'signup.profile']);
// A step this rer does not handle is reported by its kind, never failed.
const unhandledStep = task => task.runner === 'executor' && ['ready', 'leased'].includes(task.state) && !known.has(task.kind);

const text = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit && !sensitive(value) ? value.replace(/\s+/g, ' ').trim() : null;
/** An address on the seed or in the seed's repository, or null. Only https (or http on this machine) and no credentials. */
function address(value) {
 if (typeof value !== 'string' || value.length > 2000) return null;
 try {
  const url = new URL(value);
  if (url.username || url.password || sensitive(value)) return null;
  if (url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url.href;
 } catch { /* Not an address. */ }
 return null;
}
const accepted = { file: 'a file export from the old tool', key: "a read-only key for the old tool, entered in the seed's Move in page", address: "the old tool's public address, entered in the seed's Move in page" };

/** The seed's import-format document: a GitHub link pinned to its release commit (each path part is checked on its own,
 * and the 40-hex commit id is not a credential), or another plain address. */
function formatLink(value) {
 if (typeof value !== 'string' || value.length > 2000) return null;
 try {
  const url = new URL(value), pinned = url.pathname.match(/^\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/blob\/([0-9a-f]{40})\/[A-Za-z0-9_.~%/-]{1,500}$/);
  if (url.protocol === 'https:' && url.hostname === 'github.com' && pinned && !url.username && !url.password && !url.search && !url.hash
   && !url.pathname.split('/').some(part => part !== pinned[1] && sensitive(decodeURIComponent(part)))) return url.href;
 } catch { /* Not an address. */ }
 return address(value);
}
/** A Move in path on the seed (`/app/move-in`), or null. */
const movePath = value => typeof value === 'string' && /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]{0,199}$/.test(value) && !value.startsWith('//') && !sensitive(value) ? value : null;

/** What the seed's Move in step asks of this computer's agent, in words. The step carries Business's view of the seed's own
 * declaration (its pinned `importers.json` row): `{tool, app, app_name, app_address, move_in: {state, address, path, accepts,
 * export, format}}`, with `state` one of `declared`, `format` or `not_declared`. Only closed shapes and short text are printed. */
export function moveInLines(task) {
 const view = task.move_in && typeof task.move_in === 'object' ? task.move_in : {};
 const move = view.move_in && typeof view.move_in === 'object' ? view.move_in : {};
 const tool = text(view.tool, 80), app = text(view.app_name, 80) ?? text(view.app, 80), home = address(view.app_address);
 const lines = [`Step: Move ${tool ?? 'the old tool'} into ${app ?? 'its seed'} with the seed's own Move in page. The seed shows the dry run's counts, imports and undoes; Business imports nothing itself.`];
 const format = formatLink(move.format);
 const page = move.state === 'declared' ? address(move.address) : null, path = move.state === 'declared' ? movePath(move.path) : null;
 if (page) lines.push(`Move in page (use the authorized import session): ${page}`);
 else if (path) lines.push(`Move in page (use the authorized import session): ${path} on the seed${home ? ` at ${home}` : ', once it has an address'}`);
 else {
  lines.push(`This seed declares no Move in page for the tool.${home ? ` Its address: ${home}` : ''}`);
  if (move.state === 'format' && format) lines.push(`Export what the old tool offers, convert it to the seed's own import format and upload it in the seed. The format: ${format}`);
  return lines;
 }
 const takes = Array.isArray(move.accepts) ? move.accepts.filter(item => Object.hasOwn(accepted, item)) : [];
 if (takes.length) lines.push(`The seed takes: ${takes.map(item => accepted[item]).join('; or ')}.`);
 const how = text(move.export, 1000);
 if (how) lines.push(`How to export from the old tool: ${how}`);
 if (format) lines.push(`The seed's own import format (for a tool it has no importer for): ${format}`);
 return lines;
}

/** Agent steps that wait on this computer but not on run itself, in plain words. */
export function agentWaiting(tasks) {
 return [...(tasks.some(agentQuestion) ? [`A question waits for this computer's agent. Answer it with: ${businessCommand('next')}`] : []),
  ...(tasks.some(moveInStep) ? [`A Move in step waits for this computer's agent. See it with: ${businessCommand('next')}`] : []),
  ...(tasks.some(unhandledStep) ? [`Business has a step this version of rer does not handle (${[...new Set(tasks.filter(unhandledStep).map(task => kindName(task.kind)))].join(', ')}). Update rer, or do it in the browser.`] : [])];
}
const kindName = kind => typeof kind === 'string' && /^[a-z][a-z0-9._-]{0,63}$/.test(kind) ? kind : 'unknown';

function classification(task) {
 const toolId = identifier(task.question?.tool_id), vendorId = task.question?.vendor_id;
 const schema = task.question?.answer_schema, vendors = schema?.properties?.vendor_id?.enum;
 const usages = schema?.properties?.usage?.enum;
 if (!Array.isArray(vendors) || !vendors.length || vendors.some(value => typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,79}$/.test(value) || sensitive(value))
  || !vendors.includes('none') || !vendors.includes(vendorId) || sensitive(toolId)
  || !Array.isArray(usages) || usages.length !== classifications.length || classifications.some(value => !usages.includes(value))
  || schema.properties.confidence?.type !== 'number' || schema.properties.confidence.minimum !== 0 || schema.properties.confidence.maximum !== 1)
  throw Error('Business classification metadata was refused.');
 return { toolId, vendorId, vendors };
}

export async function next() {
 const signal = AbortSignal.timeout(55_000);
 const { state, api } = await paired();
 let tasks;
 try {
  // Each check-in applies the owner's latest choices for this computer.
  await applyChoices(api, state);
  tasks = await nextQuestions(api, state, signal);
 } catch (error) {
  if (state.joinService || !error.deviceUnauthorized) throw error;
  throw Error(`Business pairing expired or was revoked. This computer was ${await revokedText(await revokedByServer(state))}${serverSaid(error.reason)}`);
 }
 const delegated = tasks.find(task => agentQuestion(task) || moveInStep(task));
 if (!delegated) {
  const work = tasks.find(task => task.runner === 'executor' && Object.hasOwn(runWork, task.kind) && task.state === 'ready');
  if (work) { process.stdout.write(`Ready for run: ${runWork[work.kind]}. Start it with: ${businessCommand('run --once')}\n`); return; }
 }
 const item = delegated ?? tasks.find(task => task.runner === 'owner');
 if (!item) {
  const unhandled = agentWaiting(tasks.filter(unhandledStep));
  process.stdout.write(`${unhandled.length ? unhandled.join('\n') + '\n' : ''}${waitingFor(state)}\nNothing yet.\n`); return;
 }
 const id = identifier(item.task_id);
 if (sensitive(id)) throw Error('Business task identifier was refused by the outbound detector.');
 if (item.runner === 'owner') {
  process.stdout.write(`Business assigned ${kindName(item.kind)} (${id}) to the owner. Open the assigned task: ${ownerLink(state)}\n`); return;
 }
 if (item.kind === 'signup.profile') {
  process.stdout.write(`Agent: ${id}\nRead the company's existing profile: ${businessCommand('call business.profile.read')}\nSave its public answers: ${businessCommand('profile set --profile @FILE')}\n`);
  return;
 }
 if (moveInStep(item)) {
  process.stdout.write(`Agent: ${id}\n${moveInLines(item).join('\n')}\nWhen you have reconciled the imported data in the seed, finish this step: ${businessCommand(`done ${id} --note "what moved, from the dry run's counts"`)}\n`);
  return;
 }
 const { toolId, vendorId, vendors } = classification(item);
 process.stdout.write(`Agent: ${id}\nTool: ${toolId}\nSuggested vendor: ${vendorId}\nVendors: ${vendors.join(' | ')}\nClassify this tool using the company’s records.\nUsage: ${classifications.join(' | ')}\nRun: ${businessCommand(`answer ${id} <vendor_id|none> <usage> [confidence]`)}\n`);
}

export async function answer(id, vendorId, choice, rawConfidence = '1') {
 identifier(id);
 // Reject free text before even looking up the question or minting a bearer.
 if (typeof vendorId !== 'string' || !/^[a-z][a-z0-9-]{0,79}$/.test(vendorId) || sensitive(vendorId)) throw Error(`Choose a catalog vendor id from ${rerInvocation()} business next, or none.`);
 if (!classifications.includes(choice)) throw Error(`Choose an enum: ${classifications.join(', ')}.`);
 if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(rawConfidence)) throw Error('Choose a numeric confidence between 0 and 1.');
 const confidence = Number(rawConfidence);
 const { state, api } = await paired(), signal = AbortSignal.timeout(55_000);
 const summary = await (await mcpClient(api, state, { signal }))('explain_task', { task_id: id });
 if (summary.runner === 'owner') throw Error(`This item requires the owner in the browser: ${ownerLink(state)}`);
 if (summary.kind !== 'classify.row' || summary.runner !== 'executor') throw Error('This item does not accept a CLI classification answer.');
 const { vendors } = classification(summary);
 if (!vendors.includes(vendorId)) throw Error('Choose a catalog vendor id from this question, or none.');
 const tool = await mcpClient(api, state, { taskId: id, signal });
 let lease = summary;
 if (summary.state === 'ready') lease = await tool('answer', { task_id: id, action: 'claim', client_event_id: randomUUID(), fence: summary.fence });
 if (typeof lease.grant_id !== 'string') throw unconfirmed('Business did not return a grant for this question.');
 try {
  await tool('answer', { task_id: id, action: 'complete', client_event_id: randomUUID(), fence: lease.fence, grant_id: lease.grant_id, outputs: { vendor_id: vendorId, usage: choice, confidence } });
 } catch (error) {
  try { await tool('answer', { task_id: id, action: 'release', client_event_id: randomUUID(), fence: lease.fence, grant_id: lease.grant_id, reason: 'failed' }); } catch { /* Expiry/revocation still fences the lease. */ }
  throw error;
 }
 process.stdout.write('Business answer submitted for server validation.\n');
}

/** Finish a Move in step with a short note, through the same claim-then-complete answer door as a classification. */
export async function done(id, flag, note) {
 identifier(id);
 if (flag !== '--note' || typeof note !== 'string' || !note.trim() || note.length > 500) throw Error('Finish a Move in step with: done ID --note "what moved" (up to 500 characters).');
 if (sensitive(note)) throw Error('The note looks like it holds a secret, so it was not sent. Say what moved, without keys or tokens.');
 const { state, api } = await paired(), signal = AbortSignal.timeout(55_000);
 const summary = await (await mcpClient(api, state, { signal }))('explain_task', { task_id: id });
 if (summary.kind !== 'move.in' || summary.runner !== 'executor') throw Error('This item is not a Move in step for this computer.');
 const tool = await mcpClient(api, state, { taskId: id, signal });
 let lease = summary;
 if (summary.state === 'ready') lease = await tool('answer', { task_id: id, action: 'claim', client_event_id: randomUUID(), fence: summary.fence });
 if (typeof lease.grant_id !== 'string') throw unconfirmed('Business did not return a grant for this step.');
 try {
  await tool('answer', { task_id: id, action: 'complete', client_event_id: randomUUID(), fence: lease.fence, grant_id: lease.grant_id, outputs: { note: note.trim() } });
 } catch (error) {
  try { await tool('answer', { task_id: id, action: 'release', client_event_id: randomUUID(), fence: lease.fence, grant_id: lease.grant_id, reason: 'failed' }); } catch { /* Expiry/revocation still fences the lease. */ }
  throw error;
 }
 process.stdout.write('Business Move in step finished.\n');
}

export async function token() {
 const { api } = await paired();
 // An external headersHelper gets its own bearer. Keep the shared cache private.
 const result = await api.mintToken('mcp');
 process.stdout.write(JSON.stringify({ Authorization: `Bearer ${result.access_token}` }) + '\n');
}
