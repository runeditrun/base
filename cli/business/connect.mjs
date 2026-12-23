import { homedir } from 'node:os';
import { join } from 'node:path';
import { Api, originUrl, identifier, pause } from './api.mjs';
import { loadState, saveState, credentialHandle, deviceCredentialHandle, loadJoinPending, loadPending, savePending, clearPending, checkStateWritable, lockPairing } from './state.mjs';
import { createCredentialStore } from './keychain.mjs';
import { applyChoices } from './choices.mjs';
import { businessCommand } from './invocation.mjs';
import { Stopped, unconfirmed } from './errors.mjs';
import { agentMarkers, deviceName, workingFolder, operatingSystem } from './device.mjs';
import { pairedApi, pairingStore, revokedText } from './local-commands.mjs';
import { serverSaid } from './refusal.mjs';

// Approval moves the server's pairing expiry to ten minutes after approval, and
// approval can come up to the code's own expiry. Keep the pending pairing until
// then and let the server decide whether it was approved in time.
const approvalWindow = 600_000;

export const capabilities = ['discover.local'];

/** The agent that will answer for this computer, as the pairing reports it.
 * --agent names it: whoever writes the starter's settings passes its one agent
 * connection's kind, or pool when the connections are of both kinds (each reply
 * then names its own agent, see tool-list.mjs). Without it,
 * the agent whose own marker is on this command (the owner's agent running the
 * Connect prompt); with no marker, another agent. With two markers rer cannot tell
 * which agent answers, so connect refuses before anything is sent.
 */
export function reportedAgent(agent, env = process.env) {
 if (agent) return agent;
 const markers = agentMarkers(env);
 if (markers.length > 1) throw Error(`Both Claude Code and Codex mark this command, so rer cannot tell which agent will answer for this computer. Run the same command with --agent claude, --agent codex or --agent other naming that agent. Nothing was sent; no pairing was started.`);
 return markers[0] ?? 'other';
}

const clock = time => new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** Pair (or resume a saved device pairing) and wait for the owner to approve. */
export async function connect(options = {}) {
 if (options.business !== undefined) return connectDevice(options);
 const pending = await loadPending();
 if (pending?.flow === 'device') return connectDevice(options);
 const stored = await loadState();
 if (stored) return connectDevice({ ...options, business: stored.businessId });
 if (await loadJoinPending()) return connectDevice(options);
 const origin = originUrl(options.origin ?? pending?.origin);
 throw Error(`Set up your business: open ${origin}/business and take the prompt from the Business Connect page. It names the ID for ${businessCommand('connect --business ID')}.`);
}

const shortCode = /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;
const intervalValid = value => Number.isInteger(value) && value >= 1 && value <= 60;
const secretValid = (value, prefix) => typeof value === 'string' && value.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(value) && value.length > prefix.length && value.length <= 512;
const timestampValid = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const pairingRoute = '/api/business/executors/device-pairings';
const terminalPairing = new Map([
 ['pairing_denied', [410, 'refused in the browser']],
 ['pairing_expired', [410, 'expired']],
 ['pairing_used', [410, 'already used']],
 ['pairing_unknown', [401, 'unknown']],
 ['business_paused', [409, 'paused because the Business is paused']],
]);

function validateDevicePairing(value, origin, businessId) {
 const uri = `${origin}/business/${encodeURIComponent(businessId)}/pair`;
 if (!value || !secretValid(value.device_code, 'bz_pairing_') || typeof value.user_code !== 'string' || !shortCode.test(value.user_code)
  || value.verification_uri !== uri || value.business_id !== businessId
  || value.verification_uri_complete !== undefined && value.verification_uri_complete !== `${uri}#${value.user_code}`
  || !intervalValid(value.interval) || !timestampValid(value.expires_at)) throw Error('Business server returned an invalid device pairing response.');
}

async function connectDevice({ business, origin, timeout, agent, mode } = {}) {
 const invitation = process.env.RER_BUSINESS_CONNECT_KEY;
 delete process.env.RER_BUSINESS_CONNECT_KEY;
 const stop = new AbortController();
 const interrupt = () => stop.abort('SIGINT'), terminate = () => stop.abort('SIGTERM');
 process.on('SIGINT', interrupt); process.on('SIGTERM', terminate);
 let pending, resume, unlock, asked = false, polling = false, timedOut = false, connecting = false;
 try {
  await checkStateWritable();
  unlock = await lockPairing(stop.signal);
  const stored = await loadState();
  if (!stored && await loadJoinPending()) throw unconfirmed('A Business join is still pending here. Check this computer in Business settings.');
  pending = await loadPending();
  origin = originUrl(origin ?? stored?.origin ?? pending?.origin);
  business = identifier(business ?? pending?.businessId);
  if (stored) {
   if (stored.revoked) throw Error(`This computer was ${await revokedText(stored)}`);
   if (stored.origin !== origin || stored.businessId !== business) throw Error(`This state folder is connected to Business ${identifier(stored.businessId)} at ${originUrl(stored.origin)}. Run ${businessCommand('disconnect')}, or use another RER_BUSINESS_STATE_DIR.`);
   const store = pairingStore(stored);
   const credential = await store.get(deviceCredentialHandle(stored));
   if (!credential) throw Error(`This computer's Business credential is missing from ${store.location}. Run ${businessCommand('disconnect')}, then pair again.`);
   await unlock(); unlock = undefined;
   const api = pairedApi(stored, credential);
   if (invitation) {
    if (mode === 'desktop' && stored.joinService) throw Error('This folder is already managed by its Business join service. Run the desktop Connect command in a company folder paired through Business Connect.');
    connecting = true;
    const result = await api.post('/api/business/executors/self/connect', { key: invitation }, { quiet: true, signal: stop.signal });
    if (result?.status !== 'connected') throw unconfirmed('Business did not confirm the new connection for this computer.');
   }
   return await connected(api, stored, { reconnecting: true, desktop: mode === 'desktop' });
  }
  if (pending && Date.parse(pending.flow === 'device' ? pending.keep_until : pending.expires_at) <= Date.now()) { await clearPending(); pending = null; }
  if (pending && (pending.flow !== 'device' || pending.origin !== origin || pending.businessId !== business)) throw Error(`Business is already waiting for another pairing. Resume that command, or run ${businessCommand('disconnect')} before joining another Business.`);
  if (pending) {
   validateDevicePairing({ ...pending, business_id: pending.businessId }, origin, business);
   if (!timestampValid(pending.keep_until) || Date.parse(pending.keep_until) > Date.parse(pending.expires_at) + approvalWindow) throw Error(`The saved Business pairing is invalid. Run ${businessCommand('disconnect')}, then pair again.`);
  }
  // Both storage probes precede even the unauthenticated pairing start.
  const store = createCredentialStore();
  resume = `${businessCommand(`connect --business ${business} --origin ${origin}`)}${timeout === undefined ? '' : ` --timeout ${timeout}`}`;
  try { await store.check(); }
  catch (error) { throw Error(`${error.message} ${pending ? 'The saved pairing was kept.' : 'Nothing was sent; no pairing was started.'}`); }
  const api = new Api(origin);
  asked = !pending;
  if (!pending) {
   const kind = reportedAgent(agent), name = deviceName(), folder = workingFolder();
   if (mode === 'desktop' && !['claude', 'codex'].includes(kind)) throw Error('Run Connect in the Claude Code or Codex session that will manage this company, or name it with --agent claude or --agent codex.');
   connecting = true;
   const response = await api.post(pairingRoute, {
    business_id: business, os: operatingSystem(), agent_kind: kind, capabilities,
    ...(name ? { device_name: name } : {}), ...(folder ? { working_folder: folder } : {}),
   }, { signal: stop.signal, withStatus: true, quiet: true });
   const result = response?.body;
   try { validateDevicePairing(result, origin, business); } catch (error) { throw unconfirmed(error); }
   if (response.status !== 201 || !Number.isInteger(result.expires_in) || result.expires_in < 1 || result.expires_in > 900
    || Date.parse(result.expires_at) <= Date.now() || Date.parse(result.expires_at) > Date.now() + 900_000) throw unconfirmed('Business server returned an invalid device pairing lifetime.');
   pending = { flow: 'device', origin, businessId: business, device_code: result.device_code, user_code: result.user_code,
    verification_uri: result.verification_uri, interval: result.interval, expires_at: result.expires_at,
    keep_until: new Date(Date.parse(result.expires_at) + approvalWindow).toISOString(), next_poll_at: Date.now() + result.interval * 1000 };
   await savePending(pending);
   connecting = false;
  }
  await unlock(); unlock = undefined;
  // One write puts the fixed lines first, even without a TTY. Never echo the
  // code elsewhere in prose or errors; the fragment is not sent to a server.
  const ask = () => process.stdout.write(`Code: ${pending.user_code}\nApprove at: ${pending.verification_uri}#${pending.user_code}\nOpen the link signed in as an owner, check the code, then approve.\nWaiting until ${clock(pending.expires_at)}. Keep this command running.\nRun this same command again to keep waiting (same code).\n`);
  // A saved pairing may be approved by now, so its owner is asked only once Business answers that it still waits.
  if (asked) ask(); else process.stderr.write('Checking first whether the owner already approved this computer.\n');
  // --timeout, Ctrl-C and SIGTERM end the wait only between polls. A poll
  // already sent runs to its response (bounded by the request's own timeout):
  // the server consumes the approval when it answers with the credential, so a
  // dropped answer would cost the owner a second Approve. A credential that
  // arrives past the deadline is stored as any other.
  const deadline = timeout === undefined ? Infinity : Date.now() + timeout * 1000;
  while (!stop.signal.aborted) {
   if (Date.now() >= Date.parse(pending.keep_until)) { await clearPending(); throw Error('Business pairing expired (pairing_expired). Run the connect command again.'); }
   const next = pending.next_poll_at ?? Date.now() + pending.interval * 1000;
   if (next > deadline) { await pause(Math.max(0, deadline - Date.now()), stop.signal); timedOut = true; break; }
   await pause(Math.max(0, next - Date.now()), stop.signal);
   polling = true;
   const response = await api.post(`${pairingRoute}/poll`, { device_code: pending.device_code }, { withStatus: true, quiet: true });
   const result = response?.body;
   if (response?.status === 200 && result?.status === 'paired') {
    // The one successful response is consumed even when a local write fails.
    try {
     if (!secretValid(result.device_credential, 'bz_device_') || result.business_id !== business || !timestampValid(result.idle_expires_at)) throw unconfirmed('Business server returned an invalid device credential.');
     const folder = workingFolder();
     const state = { version: 1, credentialVersion: 2, origin, businessId: business, executorId: identifier(result.executor_id), vendorHandles: [], awakeConsent: false, ...(folder ? { workingFolder: folder } : {}) };
     const handle = credentialHandle(origin, business);
     await store.set(handle, result.device_credential);
     try { await saveState(state); } catch (error) { await store.delete(handle); throw error; }
     await clearPending();
     process.stdout.write(`Approved. Device credential stored in ${store.location}.\nThe owner has nothing left to do at the link.\n`);
     return await connected(new Api(origin, result.device_credential), state, { desktop: mode === 'desktop' });
    } finally { await clearPending(); }
   }
   if (response?.status !== 202 || !['authorization_pending', 'slow_down'].includes(result?.status)
    || !intervalValid(result.interval) || result.interval < pending.interval || !timestampValid(result.expires_at)
    || result.status === 'slow_down' && result.interval < Math.min(60, pending.interval + 5)) throw unconfirmed('Business server returned an invalid device pairing status.');
   pending = { ...pending, interval: result.interval, next_poll_at: Date.now() + result.interval * 1000 };
   await savePending(pending);
   polling = false;
   if (!asked) { asked = true; ask(); }
  }
 } catch (error) {
  // A poll's own outcome is reported even when a stop arrived while it ran.
  if (!stop.signal.aborted || polling) {
   const ended = terminalPairing.get(error.code);
   if (ended && error.status === ended[0]) { await clearPending(); throw Error(`Business pairing ${ended[1]} (${error.code}). Run the connect command again.${serverSaid(error.reason)}`); }
   throw error;
  }
 } finally {
  process.off('SIGINT', interrupt); process.off('SIGTERM', terminate);
  await unlock?.();
 }
 if (connecting) throw unconfirmed(new Stopped('Stopped during the connection request.', stop.signal.reason === 'SIGTERM' ? 143 : 130));
 if (!pending) throw new Stopped('Stopped before starting a Business pairing.', stop.signal.reason === 'SIGTERM' ? 143 : 130);
 if (timedOut && !asked) throw new Stopped('This run ended before Business could be asked again, so whether the owner approved is not known yet. Run this same command again to check (same code).', 75);
 if (timedOut) throw new Stopped(`Still waiting for approval until ${clock(pending.expires_at)}. Run this same command again to keep waiting (same code).`, 75);
 throw new Stopped(`Stopped waiting for approval. The pairing is saved: run ${resume} to resume it.`, stop.signal.reason === 'SIGTERM' ? 143 : 130);
}

// The first device-authenticated request activates the computer and applies
// the owner's choices; later choices reach it through run and next.
async function connected(api, state, options) {
 const { serviceInstalled, helper } = await applyChoices(api, state, options);
 process.stdout.write(`This computer is connected to Business at ${state.origin}.\n`);
 if (options?.desktop) process.stdout.write('The desktop helper is installed. It checks Business for work after this chat closes.\n');
 else if (serviceInstalled || state.applied?.installService === true) process.stdout.write('The background service works tasks after this chat ends.\n');
 process.stdout.write(`Run ${businessCommand('next')} to apply the owner's latest choices and see the next task.\n`);
 // The installer's own words on which rer the helper runs now: the last thing the owner reads.
 if (options?.desktop && helper) process.stdout.write(`${helper}\n`);
}

export function localRoot(path) {
 if (typeof path !== 'string' || !path || path.includes('\0')) throw Error('Task has an invalid consented scan root.');
 return path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
}
