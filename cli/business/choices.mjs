import { rerInvocation } from '../shared.mjs';
import { join } from 'node:path';
import { installService, removeService, resumeService, serviceStatus } from './service.mjs';
import { installPermissions, removePermissions } from './permissions.mjs';
import { joinServiceId } from './join-state.mjs';
import { saveState } from './state.mjs';
import { carryCheckIn } from './carry.mjs';
import { businessCommand } from './invocation.mjs';
import { describe, unconfirmed } from './errors.mjs';

// The owner's choices for this computer, as the browser words them. The
// server's field names stay internal.
export const choices = {
 installPermissions: 'Add rules so Claude Code never reads your secret files',
 awakeConsent: 'Keep this computer awake while it works',
 installService: 'Install the background service',
};
const names = Object.keys(choices);
// The published launcher can install its own package. A seed's vendored
// dispatcher can resume its receipt, without copying its checkout as a CLI.
let desktopInstaller;
export function useDesktopInstaller(installer) { desktopInstaller = installer; }

const effects = {
 installPermissions: { true: () => installPermissions({ consent: true }), false: () => removePermissions() },
 awakeConsent: { true: async () => {}, false: async () => {} },
 installService: { true: () => installService({ consent: true }), false: () => removeService() },
};
const said = {
 installPermissions: { true: 'allowed; the rules are in Claude Code settings', false: 'not allowed; no rules added' },
 // The helper's starter does this (global/join/awake.mjs).
 awakeConsent: {
  true: process.platform === 'darwin'
   ? 'allowed; while the background helper runs a session of your agent, this Mac does not go to sleep by itself. It still sleeps when you close the lid or the battery runs out'
   : 'allowed, but rer cannot do this on Linux yet. Turn off automatic suspend in this computer’s own power settings',
  false: 'not allowed; it sleeps as usual',
 },
 installService: { true: 'allowed; the service is installed and works tasks after this chat ends', false: 'not allowed; no service installed' },
};

// What this process already told the person, so a long-running supervisor
// reports each refusal or open question once rather than on every check-in.
const reported = new Set();
const once = (key, text) => { if (reported.has(key)) return; reported.add(key); process.stdout.write(text); };

// Choices with no way to take effect for the agent on this computer. The rules
// are Claude Code's own settings, so they apply where Claude Code runs: a Claude
// Code computer, or a pool whose connections include it. For Codex, which has no
// equivalent Business can write yet, and for any other agent, nothing is written
// under ~/.claude and nothing asks for a run outside the sandbox. It is recorded
// and said once.
const notApplicable = {
 installPermissions: {
  codex: 'Secret-file rules do not apply on Codex: Business has no way yet to stop Codex from reading your secret files, so it added no rules and needs nothing more for this choice.\n',
  other: 'Secret-file rules do not apply on this computer: Business writes them only for Claude Code, and this computer\'s agent is not Claude Code, so it added no rules and needs nothing more for this choice.\n',
 },
};

/** Read the owner's choices (GET /executors/self) and apply each one that
 * changed since this computer last applied it, then say which were applied.
 * connect, run and next all call this, so connect never has to run again.
 * A choice that cannot be applied here (an agent sandbox that cannot write
 * outside its folder) is named with its cause and tried again next check-in.
 */
export async function applyChoices(api, state, { connecting = false, reconnecting = false, desktop = false, servicing = false, signal } = {}) {
 let self;
 // A server without this route answers a device credential with 403 (or 404):
 // nothing is decided yet. On a new computer this first request activates it.
 try {
  self = await api.get('/api/business/executors/self', { signal });
  if (!self || typeof self !== 'object' || Array.isArray(self)) throw unconfirmed('Business returned an invalid check-in.');
 }
 catch (error) {
  if (!error.definiteRefusal || ![403, 404].includes(error.status)) throw error;
  once(`self:${error.message}`, `Business could not read this computer's choices. ${describe(error)}\n`);
 }
 // Use the server's per-computer scan state, rather than interpreting every
 // unfinished scan as missing consent. Do not persist paths from the response.
 state.localScan = self?.local_scan ? { allowed: self.local_scan.allowed === true, state: self.local_scan.state } : undefined;
 const carried = await carryCheckIn(state, self, { summarize: true });
 const desktopApproved = self?.desktop_management === true && self.state === 'active' && self.optIns?.installService === true;
 if (desktop && !desktopApproved) throw Error('This pairing has no active desktop helper approval. Check this computer in Business settings.');
 if (self?.desktop_management && self.optIns?.installService === true && !state.desktopService) {
  state.desktopService = joinServiceId(state.origin, state.executorId);
  await saveState(state);
 }
 const available = state.joinService || servicing ? names.filter(name => name !== 'installService') : names;
 const decided = Object.fromEntries(available.map(name => [name, typeof self?.optIns?.[name] === 'boolean' ? self.optIns[name] : null]));
 if (state.desktopService && self && !self.desktop_management) decided.installService = false;
 // The agent this computer reported when it paired, as the owner's browser words its choices:
 // the Claude Code rules apply to Claude Code and to a pool. An unknown agent (no route yet) decides nothing.
 const agent = self?.device?.agent_kind?.value;
 const inapplicable = Object.fromEntries(Object.entries(notApplicable).filter(() => agent && !['claude', 'pool'].includes(agent)).map(([name, text]) => [name, text[agent] ?? text.other]));
 const applied = state.applied ?? {}, lines = [], refused = [], unavailable = [];
 let serviceInstalled = false;
 for (const name of available) {
  if (inapplicable[name]) {
   if (applied[name] !== 'not-applicable') { applied[name] = 'not-applicable'; unavailable.push(inapplicable[name]); }
   continue;
  }
  const choice = decided[name];
  if (choice === null) continue;
  const desktopId = name === 'installService' && state.desktopService;
  if (desktopId && choice && !desktopApproved) {
   if (connecting) process.stdout.write('This computer has no active desktop helper approval. The helper was left unchanged.\n');
   continue;
  }
  const unchanged = applied[name] === choice;
  if (unchanged && !(desktopId && (connecting || desktop))) continue;
  try {
   if (desktopId && choice && !desktop) {
    const { installed, running, pending, stopping, failed } = await serviceStatus({ joinId: desktopId, checkExit: true });
    // A retained receipt can outlast the unit file while Stop is still
    // in progress. Don't fall through to setup on renewed approval.
    if (pending) {
     if (connecting) {
      const problem = stopping ? 'is still stopping' : 'has a pending state change';
      process.stdout.write(`The desktop helper ${problem}. It was left unchanged. Wait a moment, then run ${businessCommand('status')} in this folder.\n`);
     }
     continue;
    }
    // A start can take effect before Connect saves the choice. Even with
    // false or no record, a stopped unit may be a local Stop. A receipt
    // alone also survives withdrawal, so allow setup when the unit is gone.
    if (running && !installed) throw Error('The desktop helper is running without its service file. Check the service before running Connect again.');
    if (installed || unchanged || failed) {
     serviceInstalled = running;
     if (connecting && !running) {
      const problem = failed ? 'failed' : installed ? 'is stopped. This may be a local Stop or an interrupted setup' : 'has no installed service file';
      process.stdout.write(`The desktop helper ${problem}. It was left unchanged. To start it, use the packaged Connect command with --mode desktop in this folder.\n`);
     }
     continue;
    }
   } else if (desktopId && !choice && unchanged) {
    // Withdrawal still removes an unconfirmed start, even with false saved.
    const { installed, running } = await serviceStatus({ joinId: desktopId });
    if (!installed && !running) continue;
   }
   if (desktopId) {
    if (choice) {
     if (desktopInstaller) await desktopInstaller(state, self);
     else if (!await resumeService({ joinId: desktopId })) throw Error('Install the desktop helper with the packaged rer in the Business Connect command.');
    } else await removeService({ joinId: desktopId, keepReceipt: true });
   } else await effects[name][choice]();
   applied[name] = choice;
   if (name === 'installService' && choice) serviceInstalled = true;
   const message = desktopId && choice ? 'allowed; the desktop helper is installed' : said[name][choice];
   lines.push(`  - ${choices[name]}: ${message}\n`);
  } catch (error) { if (desktopId && connecting) throw error; refused.push({ name, error }); }
 }
 state.applied = applied;
 state.awakeConsent = applied.awakeConsent === true;
 if (lines.length || unavailable.length) await saveState(state);
 if (lines.length) process.stdout.write(`Applied the owner's choices for this computer:\n${lines.join('')}`);
 for (const text of unavailable) process.stdout.write(text);
 for (const { name, error } of refused) {
  once(`refused:${name}:${error.message}`, `Not applied yet: ${choices[name]}. ${describe(error)} The run and next commands try again at each check-in; to apply it now, run ${businessCommand('next')} outside the agent sandbox or in your own terminal.\n`);
 }
 const undecided = available.filter(name => decided[name] === null && !inapplicable[name]);
 if (undecided.length) {
  once('undecided', `Optional choices for this computer (nothing waits on them):\n${undecided.map(name => `  - ${choices[name]}\n`).join('')}The owner can make these choices whenever they like on this computer's row in ${state.origin}/business/${encodeURIComponent(state.businessId)}/settings. The run and next commands apply the choices at their next check-in, ${reconnecting ? 'without pairing again' : 'so connect does not need to run again'}.\n`);
 }
 once('choices-next-step', `Run ${businessCommand('next')} to see the next task.\n`);
 if (carried?.summaryChanged) {
  const count = carried.checkouts.length;
  process.stdout.write(count
   ? `Refreshed ${count} local app carry ${count === 1 ? 'file' : 'files'} for ${JSON.stringify(carried.name)}:\n${carried.checkouts.map(checkout => `  - ${join(checkout, '.rer/local/business.json')}\n`).join('')}Supporting apps apply these values when they read their carry file.\n`
   : `No local app carry files changed for ${JSON.stringify(carried.name)}.\n`);
  for (const checkout of carried.unchanged) process.stdout.write(`Already current: ${join(checkout, '.rer/local/business.json')}\n`);
  if (carried.failed) process.stdout.write(`${carried.failed} local app carry ${carried.failed === 1 ? 'file could' : 'files could'} not be refreshed; see the carry warnings.\n`);
  if (!count && !carried.unchanged.length && !carried.failed) process.stdout.write(`No local apps were found. Run ${businessCommand('next')} in the folder where ${rerInvocation()} list shows your apps.\n`);
 }
 return { applied: lines.length, serviceInstalled, self };
}
