import { rerInvocation } from './shared.mjs';
import { Worker } from 'node:worker_threads';
import { createInterface } from 'node:readline';
import { setTimeout as pause } from 'node:timers/promises';
import { userInfo } from 'node:os';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { browserCommand, browsersPresent, checkoutPlaywright, ensureChromium, installedChrome } from './browser-runtime.mjs';
import { invalid, missing, RerError } from './errors.mjs';
import { allowedMinutes, loadScale, scaled, slowNote } from './load-scale.mjs';

const browserSetupBase = 300000;
// A persona link is valid for 15 minutes; a wait scaled past that would outlive it.
const personaLinkBudget = 14 * 60000;

// Use the browser protocol itself: fragment exchange, cookies, server and
// client redirects, and rendered content. No application destination is fixed.
export async function ownerEntryReady(root, link, signal, store, { persona = false, startupLog = store?.logPath, probe = runProbe } = {}) {
 // A busy computer stretches every step, so the default budget is the allowance
 // the launch prints ("Allow up to N minutes"), one number from one source; an
 // explicit RER_OWNER_READY_TIMEOUT_MS is taken as given. A fresh dev server can
 // still be compiling its first client module graph, and a reattach checks an
 // application that may be just as slow to answer.
 const scale = loadScale(), explicit = process.env.RER_OWNER_READY_TIMEOUT_MS !== undefined;
 const timeout = Number(process.env.RER_OWNER_READY_TIMEOUT_MS ?? Math.min(allowedMinutes(scale.load, scale.cores) * 60000, persona ? personaLinkBudget : Infinity));
 const browserSetupTimeout = scaled(browserSetupBase, scale);
 const slow = scale.busy && !explicit ? ` ${slowNote(scale)} The wait was lengthened to ${Math.round(timeout / 1000)} seconds for it, the allowance the launch prints.` : '';
 if (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 2147483647) throw invalid('RER_OWNER_READY_TIMEOUT_MS must be positive integer milliseconds, at most 2147483647.');
 const homeOverride = process.env.RER_OWNER_BROWSER_HOME;
 if (homeOverride !== undefined && (!isAbsolute(homeOverride) || !(await stat(homeOverride).catch(() => null))?.isDirectory())) {
  throw invalid('RER_OWNER_BROWSER_HOME must be an absolute path to an existing directory.');
 }
 const log = startupLog ? `Startup log: ${store?.redact(startupLog) ?? startupLog}. ` : '';
 // The checkout's own browser when it is there, else the computer's Chrome, and
 // the download only without one or when that Chrome twice does not start.
 let chrome, chromeFailures = 0;
 const useInstalledChrome = async () => {
  chrome = chromeFailures < 2 && !await browsersPresent(root) ? await installedChrome(root) : undefined;
  if (chrome) store?.report(`Checking the page with the Chrome installed on this computer (${chrome}); no browser is downloaded.`);
  return Boolean(chrome);
 };
 // A cold download (or its queue wait) must not spend the page's render budget.
 const provisionBrowser = async limitMs => {
  if (store) {
   const setupTimeout = AbortSignal.timeout(limitMs);
   try {
    await (await import('./preview-chromium.mjs')).reusePreviewChromium(root);
    if (await useInstalledChrome()) return;
    await ensureChromium(root, store, AbortSignal.any([signal, setupTimeout].filter(Boolean)));
   } catch (error) {
    signal?.throwIfAborted();
    if (!setupTimeout.aborted) throw error;
    throw new RerError('owner_entry_not_ready', `Headless Chromium setup did not finish within ${limitMs / 1000} seconds.${scale.busy ? ` ${slowNote(scale)}` : ''} No ready link was announced. ${log}Run the command again to resume browser setup.`, 1);
   }
  } else if (!await browsersPresent(root) && !await useInstalledChrome()) {
   throw missing(`Owner entry verification needs the checkout’s headless browser. ${log}Run ${rerInvocation()} verify to provision it, then run the command again.`);
  }
 };
 await provisionBrowser(browserSetupTimeout);
 // macOS Chromium expects the account's system home for keychain services.
 // Playwright still creates a temporary profile for every launch. Cache and
 // project lookup take place in the worker with the installer's original HOME.
 const browserHome = homeOverride ?? (process.platform === 'darwin' ? userInfo().homedir : undefined);
 const entry = new URL(link), began = performance.now(), deadline = began + timeout;
 const pageMs = scaled(5000, scale);
 let result, browserExit, attempts = 0, backoff = 250;
 // Keep probing until ready or the readiness budget runs out: an early browser
 // launch/disconnect blip must not abort a multi-minute readiness budget on its
 // first failure while the server is still alive (an app exit aborts `signal`).
 while (!signal?.aborted) {
  const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
  attempts++;
  ({ result, browserExit } = await probe({ root, link, timeout: remaining, browserHome, pageMs, executablePath: chrome }, signal));
  signal?.throwIfAborted();
  if (result?.ready) return;
  // Probing again cannot supply a system library (a new server or container has none of Chromium's): say so now, unless
  // it was the installed Chrome that lacked one and the checkout's own browser can still be tried.
  if (!(chrome && store) && /missing browser system library/.test(browserExit ?? '')) throw new RerError('browser_libraries_missing', `The app started, but its owner entry could not be checked: this computer lacks system libraries the checkout's Chromium needs. No ready link was announced. ${log}On Debian or Ubuntu, install them from the checkout with: ${rerInvocation()} ${browserCommand(root, checkoutPlaywright(root).cli, 'install-deps chromium')} (it uses sudo unless you are root). Then run the same rer command again.`, 3);
  const left = deadline - performance.now();
  if (left <= 0) break;
  await pause(Math.min(backoff, left), undefined, { signal }).catch(() => {});
  signal?.throwIfAborted();
  backoff = Math.min(backoff * 2, 2000);
  if (chrome && (!result || result.stopped === 'Chromium launch failed')) chromeFailures++;
  if (store && (chrome && chromeFailures > 1 || /browser file or executable missing/i.test(browserExit ?? '')) && !await browsersPresent(root)) {
   const repairLeft = Math.floor(deadline - performance.now());
   if (repairLeft > 0) await provisionBrowser(Math.min(browserSetupTimeout, repairLeft));
  }
 }
 signal?.throwIfAborted();
 const entryName = entry.origin + entry.pathname;
 const last = result ? `${result.destination}: ${result.last}. ${result.client}.` : `${entryName}: browser did not open the entry.`;
 const tries = attempts > 1 ? ` (${attempts} probe attempts)` : '';
 const diagnostics = result?.stopped || !result
  ? ` ${result?.stopped ?? 'Owner-entry browser probe stopped'}${browserExit ? ` (${browserExit})` : ''}${tries}.`
  : '';
 const elapsed = Math.round(performance.now() - began);
 const when = elapsed < timeout
  ? `after ${elapsed} ms (readiness budget ${timeout} ms)`
  : `within ${timeout} ms`;
 const message = `Owner entry ${entryName} did not become ready ${when}. Destination ${last}${diagnostics}${slow} No ready link was announced. ${log}Check startup output, then run the command again.`;
 // The entry page reads account-bound links, but the server did not redeem one.
 const hint = "The seed's dev owner-entry route may lack the persona redeemer. See “Local dev identity and the key gate” in Base's operator-auth adoption guide (https://github.com/runeditrun/base/blob/main/modules/operator-auth/README.md#local-dev-identity-and-the-key-gate).";
 throw new RerError('owner_entry_not_ready', message, 1, persona && !result?.stopped && result?.exchanged === false ? { humanMessage: `${message} ${hint}` } : {});
}

async function runProbe(data, signal) {
 signal?.throwIfAborted();
 const worker = new Worker(new URL('./owner-entry-probe.mjs', import.meta.url), {
  workerData: data, stderr: true,
  env: { ...process.env, DEBUG: 'pw:browser', DEBUG_COLORS: '0', DEBUG_FILE: '' },
 });
 const lines = createInterface({ input: worker.stderr });
 let result, reason, exit;
 lines.on('line', line => {
  const status = /pw:browser \[pid=\d+\] <process did exit: exitCode=(-?\d+|null), signal=(SIG[A-Z0-9]+|null)>/.exec(line);
  if (status) exit = status[2] === 'null' ? `exit code ${status[1]}` : `signal ${status[2]}`;
  if (!reason && /pw:browser \[pid=\d+\]\s*\[err\]/.test(line)) {
   reason = [
    [/keychain/i, 'keychain error'],
    [/crashpad.*(?:failed|error)|--database is required/i, 'crash-reporting directory error'],
    [/no usable sandbox|sandbox initialization failed/i, 'sandbox initialization failed'],
    [/error while loading shared libraries/i, 'missing browser system library'],
    [/permission denied|EACCES/i, 'permission denied'],
    [/ENOENT|no such file or directory/i, 'browser file or executable missing'],
   ].find(([pattern]) => pattern.test(line))?.[1];
  }
 });
 const abort = () => worker.postMessage('cancel');
 signal?.addEventListener('abort', abort, { once: true });
 if (signal?.aborted) abort();
 try {
  await Promise.all([
   new Promise(resolve => { worker.on('message', value => { result = value; }); worker.on('error', () => { reason ??= 'browser probe worker failed'; }); worker.once('exit', resolve); }),
   new Promise(resolve => lines.once('close', resolve)),
  ]);
  return { result, browserExit: [exit, reason].filter(Boolean).join(', ') };
 } finally { signal?.removeEventListener('abort', abort); }
}
