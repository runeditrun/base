import { rerInvocation } from '../../onboarding/rer-invocation.mjs';
import { humanError } from '../../cli/human-error.mjs';
// What `rer dev` prints while it launches: a progress line at least every 20
// seconds (a `progress` event with --json), then the dispatcher's ready lines.
import { readyLine, readySummary } from '../../cli/ready-summary.mjs';
import { launchSummary } from '../../cli/run-transfers.mjs';
import { contained } from '../../cli/project.mjs';
import { shared } from '../../cli/shared.mjs';
import { openUrl as keyOpenUrl, personaOpenUrl, requireDevKey } from '../../cli/dev-identity.mjs';
import { statSync } from 'node:fs';
import { availableParallelism, loadavg } from 'node:os';
import { join } from 'node:path';

const elapsed = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };
const quiet = 20000;

// On an idle computer a first start takes about a minute; a shared or busy one
// stretches every step by about its load per core. Say so while the person waits,
// with a ceiling that grows with that load rather than a fixed one it can outlive.
const busy = (load, cores) => load / cores >= 1.5;
export const allowedMinutes = (load = loadavg()[0], cores = availableParallelism()) => busy(load, cores) ? Math.max(10, Math.ceil(load / cores * 1.5)) : 10;
export function waitAdvice(load = loadavg()[0], cores = availableParallelism()) {
 if (!busy(load, cores)) return `This usually takes about a minute. Allow up to ${allowedMinutes(load, cores)} minutes`;
 return `This computer is busy (load ${Math.round(load)} on ${cores} cores), so each step runs about ${Math.round(load / cores)} times slower than usual. Allow up to ${allowedMinutes(load, cores)} minutes`;
}

// The launch's newest log write: preparation writes launch.log, the starting
// server server.log (reuse.log when it asks a running one).
function newestLog(directory, now) {
 let newest;
 for (const name of ['launch.log', 'server.log', 'reuse.log']) {
  try { const path = join(directory, name), changed = statSync(path).mtimeMs; if (!newest || changed > newest.changed) newest = { path, changed }; } catch {}
 }
 return newest && { path: newest.path, ago: elapsed(Math.max(0, now - newest.changed)) };
}

// A wait line. Once the wait passes the longest time it said to allow
// (`promised`, in minutes), it says so from then on instead of repeating an
// allowance: the launch is still running (its worker is alive, or this command
// would have said it stopped), on which step and for how long, and the log
// whose changes show that it is working. No deadline: the launch keeps going.
export function waitLine({ current, stepMs, totalMs, overdue, promised, directory, stopHint, now = Date.now(), load = loadavg()[0], cores = availableParallelism() }) {
 const dev = `${rerInvocation()} dev`;
 if (!overdue) return `still ${current} (${elapsed(stepMs)}). ${waitAdvice(load, cores)}; if this command is stopped, run ${dev} again to reattach.`;
 const log = directory && newestLog(directory, now);
 const quietMinutes = Math.max(5, Math.ceil(load / cores * 2));
 return [
  `still ${current} (${elapsed(stepMs)} on this step, ${elapsed(totalMs)} in all).`,
  `That is longer than this said to allow (up to ${promised} minutes)${busy(load, cores) ? ` on a computer this busy (load ${Math.round(load)} on ${cores} cores)` : ''}, but the launch is still running: had it failed or stopped, this would say so.`,
  log ? `It is working while its log keeps changing: ${log.path} last changed ${log.ago} ago.` : 'It is working while this step keeps moving.',
  `It is stuck only if neither this step nor that log has changed for ${quietMinutes} minutes; then stop it with ${stopHint} and run ${dev} again.`,
  `If this command is stopped, run ${dev} again to reattach.`,
 ].join(' ');
}

// `keyless` (a start by the front door, whose log this is): the ready lines
// leave out the dev-key link, so the door's files never hold a key.
export function printer({ json, stopHint, keyless = false, root, directory, persona }) {
 const started = Date.now();
 // The wait the person sees starts with this command (or, attached, with the launch).
 let launchStarted = Math.min(started, performance.timeOrigin);
 // The longest wait a line has allowed, and whether the wait has passed it.
 let promised = 0, overdue = false;
 let current = 'preparing', last = Date.now(), phaseStarted = last, currentPhase;
 const event = (name, fields) => process.stdout.write(JSON.stringify({ version: 1, verb: 'dev', event: name, ...fields }) + '\n');
 const line = text => process.stderr.write(`rer dev: ${text}\n`);
 const progress = (phase, message) => {
  last = Date.now();
  if (json) event('progress', { phase, message, elapsedSeconds: Math.round((last - started) / 1000) });
  else line(message);
 };
 return {
  phase({ phase, message }) { if (phase !== 'note') { if (phase !== currentPhase) phaseStarted = Date.now(); currentPhase = phase; current = message; } progress(phase, message); },
  attaching(startedAt) { launchStarted = Math.min(launchStarted, startedAt); progress('attach', `attaching to the launch already preparing this checkout (started ${elapsed(Date.now() - startedAt)} ago)`); },
  heartbeat() {
   const now = Date.now();
   if (now - last < quiet) return;
   const load = loadavg()[0], cores = availableParallelism(), totalMs = now - launchStarted;
   if (!overdue) promised = Math.max(promised, allowedMinutes(load, cores));
   overdue ||= totalMs >= promised * 60000;
   progress('waiting', waitLine({ current, stepMs: now - phaseStarted, totalMs, overdue, promised, directory, stopHint, now, load, cores }));
  },
  // The dispatcher's ready event, as its own human ready lines.
  async ready(ready, { log, pid }) {
   const link = ready.openUrl ? new URL(ready.openUrl) : null;
   const fragment = new URLSearchParams(link?.hash.slice(1));
   if (keyless) { const { openUrl, ...rest } = ready; ready = rest; }
   else if (root && fragment.get('rer-persona') === '[REDACTED]') {
    // The journal carries only the grant's public fields. Recreate the
    // signature for this invocation without reading or replacing the owner link.
    const openUrl = await personaOpenUrl(link.origin, await requireDevKey(root), {
     as: fragment.get('as'), email: fragment.get('email'),
    }, Number(fragment.get('expires')));
    ready = { ...ready, openUrl };
   }
   else if (root && fragment.get('rer-dev') === '[REDACTED]' && fragment.get('as') && (fragment.get('as') !== 'owner' || persona !== undefined)) {
    // `--as` on a seed whose dev layer predates person-bound links: the key
    // link for that person, never the owner link saved in .rer/local (which
    // `--as`, `--as owner` included, never writes).
    ready = { ...ready, openUrl: keyOpenUrl(link.origin, await requireDevKey(root), { path: link.pathname, as: fragment.get('as') }) };
   }
   else if (root && fragment.get('rer-dev') === '[REDACTED]') {
    // The journal never transports the credential. Only the caller's final
    // handoff reads the private link the dispatcher saved inside .rer/local.
    const { readPrivateFile } = await shared('private-files.mjs');
    const openUrl = (await readPrivateFile(await contained(root, '.rer/local/open-url', { privateFile: true }))).trim();
    ready = { ...ready, openUrl, ...(ready.ownerOpenUrl ? { ownerOpenUrl: openUrl } : {}) };
   }
   if (json) { event('server', { pid, log }); process.stdout.write(JSON.stringify(ready) + '\n'); return; }
   const out = root
    ? [...readySummary(ready), ...await launchSummary(root), '', 'Details for tools and troubleshooting:', `RER_READY ${ready.url}`]
    : [readyLine(ready), `RER_READY ${ready.url}`];
   if (ready.openUrl) {
    if (ready.signedInAs) out.push(`RER_SIGNED_IN ${ready.signedInAs}`);
    out.push(`RER_OPEN ${ready.openUrl}`);
   }
   // A seed with a run site: its static homepage, /run and docs, served locally.
   // The checkout summary above already labels it for people.
   if (ready.siteUrl) out.push(...(root ? [] : [`Site: ${ready.siteUrl}`]), `RER_SITE ${ready.siteUrl}`);
   out.push(`The server keeps running in the background${pid ? ` (PID ${pid})` : ''}. Stop it with: ${stopHint}`);
   if (log) out.push(`Server log (private): ${log}`);
   process.stdout.write(out.join('\n') + '\n');
  },
  failure(failure) {
   if (json) {
    if (failure.event) process.stdout.write(JSON.stringify(failure.event) + '\n');
    else event('error', { code: 'launch_refused', message: failure.message, exitCode: failure.exitCode });
    event('result', { ok: false, exitCode: failure.exitCode });
   } else process.stderr.write(humanError(failure, { retry: /Correct the cause, then run (.+) again\./.exec(failure.message)?.[1] }) + '\n');
  },
 };
}
