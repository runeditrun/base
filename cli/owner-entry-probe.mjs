import { parentPort, workerData } from 'node:worker_threads';
import { setTimeout as pause } from 'node:timers/promises';
import { localResolverRule, loopbackEntry, routeLoopback } from './owner-loopback.mjs';
import { checkoutPlaywright } from './browser-runtime.mjs';

// This worker keeps Playwright's browser process logging out of the command's
// output. The parent extracts exit status and known causes from its stderr.
const cancellation = new AbortController();
// The result goes to the parent once, at the end. What the check waits for in
// the meantime goes to whoever listens, so that a long wait can name it.
const progress = new BroadcastChannel('rer-owner-entry');
let told;
const waitsFor = text => { if (text !== told) progress.postMessage(told = text); };
// A bar must stand still, and the page must have asked for nothing, this long
// before the bar counts as part of a finished page. A page that keeps asking
// for data beside a bar that never moves is polling, not loading.
const BAR_STILL_MS = 2000, REQUESTS_STILL_MS = 500, POLLING_MS = 60000;
parentPort.once('message', () => cancellation.abort());
try { parentPort.postMessage(await probe(workerData, cancellation.signal)); }
finally { progress.close(); parentPort.close(); }

async function probe({ root, link, timeout, browserHome, pageMs = 5000, executablePath }, signal) {
 const { playwright } = checkoutPlaywright(root);
 const entry = new URL(link), deadline = performance.now() + timeout;
 const local = loopbackEntry(entry);
 const bounded = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
 let browser, page, lastState, destination = entry, last = 'browser did not open the entry', documents = 0, status, exchanged = !entry.hash, lastReload = 0;
 let phase = 'launch', stopped, observedAt, exchangeStatus, pageErrors = 0, failedAssets = 0, httpAssetErrors = 0;
 let bars, barsSince = 0, requestsSince = 0;
 const requests = new Set();
 const settle = request => { if (requests.delete(request) && !requests.size) requestsSince = performance.now(); };
 const elapsed = () => Math.round(performance.now() - (deadline - timeout));
 const remaining = () => Math.max(1, Math.ceil(deadline - performance.now()));
 const name = url => url.origin + url.pathname; // Fragments and query values may be credentials.
 // The exchange waited for, by the fragment's field name (never its value), and what came instead.
 const field = [...new URLSearchParams(entry.hash.slice(1)).keys()].find(key => key.startsWith('rer-'));
 const sent = field ? `#${field} link` : "link's fragment";
 const exchangeMissed = () => `entry exchange not observed: waited for the page to POST the ${sent} to ${entry.pathname} and get 2xx; ${
  exchangeStatus !== undefined ? `that POST answered HTTP ${exchangeStatus}`
  : destination.hash && documents <= 1 && lastState?.readyState === 'complete'
   ? `the page loaded, kept the link's fragment and posted nothing, so ${pageErrors ? `its script failed (pageErrors=${pageErrors}) or` : 'its script'} does not read ${field ? `#${field}` : 'it'}`
   : 'no POST was seen'}`;
 const close = () => { void browser?.close().catch(() => {}); };
 bounded.addEventListener('abort', close, { once: true });
 try {
  bounded.throwIfAborted();
  waitsFor("the checkout's headless browser to start");
  browser = await playwright.chromium.launch({
   headless: true, timeout: remaining(), ...(executablePath && { executablePath }),
   ...(browserHome === undefined ? {} : { env: { ...process.env, HOME: browserHome } }),
   args: ['--use-mock-keychain', '--password-store=basic', ...(local ? [localResolverRule] : [])],
  });
  phase = 'opening a browser page';
  bounded.throwIfAborted();
  const context = await browser.newContext();
  page = await context.newPage();
  page.on('crash', () => { stopped = 'Chromium renderer crashed'; });
  page.on('pageerror', () => { pageErrors++; });
  const clientAsset = request => ['script', 'stylesheet'].includes(request.resourceType());
  page.on('request', request => {
   if (request.isNavigationRequest() && request.frame() === page.mainFrame()) requests.clear();
   if (['document', 'script', 'fetch', 'xhr'].includes(request.resourceType())) requests.add(request);
  });
  page.on('requestfinished', settle);
  page.on('requestfailed', request => { settle(request); if (clientAsset(request)) failedAssets++; });
  // An owner credential and its cookies must never travel to another origin.
  if (local) await routeLoopback(page, entry.origin, bounded);
  else await context.route('**/*', route => {
   const url = new URL(route.request().url());
   return url.origin === entry.origin || !['http:', 'https:'].includes(url.protocol) ? route.continue() : route.abort();
  });
  page.on('response', response => {
   const request = response.request();
   const responseUrl = new URL(response.url());
   if (response.status() >= 400 && clientAsset(request)) httpAssetErrors++;
   if (/^text\/event-stream/i.test(response.headers()['content-type'] ?? '')) settle(request); // It stays open by design.
   if (request.method() === 'POST' && responseUrl.origin === entry.origin && responseUrl.pathname === entry.pathname) {
    exchangeStatus = response.status();
    if (response.ok()) exchanged = true;
   }
   if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
    documents++; status = response.status(); destination = new URL(response.url());
   }
  });
  phase = 'loading the entry';
  waitsFor(`${name(entry)} to answer`);
  try { await page.goto(link, { waitUntil: 'domcontentloaded', timeout: Math.min(pageMs, remaining()) }); } catch { last = 'entry document did not finish loading'; }
  lastReload = performance.now();
  if (browser.isConnected()) phase = 'waiting for the owner page to render';
  while (!stopped && !bounded.aborted && browser.isConnected()) {
   const currentUrl = page.url();
   const unloaded = currentUrl === 'about:blank' || currentUrl.startsWith('chrome-error://');
   destination = new URL(unloaded ? entry.href : currentUrl);
   const state = unloaded ? null : await page.evaluate(() => {
    const visible = element => !!(element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
    const area = document.querySelector('main') ?? document.body, text = area?.innerText.trim() ?? '';
    const retry = /the workspace is busy|trying again in a few seconds/i.test(text);
    const loading = [...area?.querySelectorAll('[role="status"]') ?? []].some(element => visible(element) && /^loading\b/i.test(element.innerText.trim()));
    const label = bar => bar.getAttribute('aria-label') ?? document.getElementById(bar.getAttribute('aria-labelledby'))?.textContent ?? bar.innerText;
    const shown = [...document.querySelectorAll('[role="progressbar"]')].filter(visible);
    const busy = retry ? 'a notice that it is busy and tries again'
     : loading || /^loading[.\s…]*$/i.test(text) || shown.some(bar => /^\s*(loading|please wait)\b/i.test(label(bar) ?? '')) ? 'a loading message'
     : [...document.querySelectorAll('[aria-busy="true"]')].some(visible) ? 'a part marked aria-busy'
     : shown.length && !shown.reduce((rest, bar) => rest.replace(bar.innerText.trim(), ''), text).trim() ? 'a progress bar and nothing else' : false;
    // A bar alone does not say whether the page is loading or shows how far
    // something has come. The caller tells by what the page does next.
    const bars = shown.length ? JSON.stringify(shown.map(bar => [bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuetext'), bar.innerText])) : undefined;
    // An owner destination may be a read-only status page. Its controls may
    // also live outside the light DOM; visible rendered content is enough,
    // provided all exchange, navigation and interstitial checks below pass.
    const usable = !!text && !!area && visible(area);
    return { busy, bars, retry, usable, readyState: document.readyState, scripts: document.scripts.length, refresh: !!document.querySelector('meta[http-equiv="refresh" i]') };
   }).catch(() => null); // A navigation can replace the execution context.
   if (state) {
    const now = performance.now();
    if (state.bars !== bars) { bars = state.bars; barsSince = now; }
    const still = now - barsSince;
    const asking = [...requests].some(request => ['document', 'script'].includes(request.resourceType())) || still < POLLING_MS && (requests.size > 0 || now - requestsSince < REQUESTS_STILL_MS);
    if (bars !== undefined && (state.readyState !== 'complete' || still < BAR_STILL_MS || asking)) state.busy ||= 'a progress bar while it still loads';
   }
   if (state) lastState = { ...state, status, elapsed: elapsed() };
   // Retain observations for diagnostics only. Readiness still requires a
   // successful read of the current document, never a cached usable page.
   const observed = lastState;
   const conditions = [
    observed && !observed.usable && 'no rendered owner content',
    observed?.busy && `busy/retry interstitial: the page shows ${observed.busy}`,
    observed?.refresh && 'refresh interstitial',
   ].filter(Boolean);
   const failed = [
    !exchanged && exchangeMissed(),
    entry.hash && documents <= 1 && 'destination document not observed after entry',
    !(status >= 200 && status < 300) && 'destination status is not 2xx',
    !state && (observed ? 'destination DOM could not be read again' : 'destination DOM unavailable'),
    ...conditions,
    destination.hash && 'destination still has a fragment',
    destination.origin !== entry.origin && 'destination is cross-origin',
   ].filter(Boolean);
   last = `HTTP ${status ?? 'unknown'} (${failed.join('; ')}). Readiness: exchanged=${exchanged}, documents=${documents}, usable=${observed?.usable ?? 'unknown'}, busy=${observed ? !!observed.busy : 'unknown'}, refresh=${observed?.refresh ?? 'unknown'}, fragment=${!!destination.hash}, sameOrigin=${destination.origin === entry.origin}`;
   if (observed) last += `. Last seen: HTTP ${observed.status ?? 'unknown'} (${conditions.join('; ') || 'rendered owner content'})`;
   if (!failed.length && !stopped && !bounded.aborted && browser.isConnected()) return { ready: true };
   waitsFor(status === undefined ? `${name(destination)} to answer`
    : !(status >= 200 && status < 300) ? `${name(destination)} to answer with a page (it answers HTTP ${status})`
    : !exchanged ? `${name(entry)} to redeem its sign-in link`
    : observed?.busy ? `${name(destination)} to finish loading (it shows ${observed.busy})`
    : observed && !observed.usable ? `${name(destination)} to show its content`
    : `${name(destination)} to be ready (${failed[0]})`);
   // Retry an initial entry load that failed (about:blank, chrome-error://, no status)
   // or an unexchanged entry that hit an error/interstitial by navigating to `link`
   // again so the fragment is re-sent. Server interstitials on a loaded destination
   // get a reload; client navigation/loading gets time to finish on its own.
   const retryEntry = unloaded || status === undefined || (!exchanged && entry.hash && (status >= 400 || state?.retry || state?.refresh));
   const retryAfter = unloaded || status === undefined ? 250 : 1000;
   if (retryEntry && performance.now() - lastReload > retryAfter) {
    lastReload = performance.now();
    phase = 'loading the entry';
    try {
     await page.goto(link, { waitUntil: 'domcontentloaded', timeout: Math.min(pageMs, remaining()) });
     if (browser.isConnected()) phase = 'waiting for the owner page to render';
    } catch { last = 'entry document did not finish loading'; }
   } else if (status && (status >= 400 || state?.retry || state?.refresh) && performance.now() - lastReload > 1000) {
    lastReload = performance.now();
    try { await page.reload({ waitUntil: 'domcontentloaded', timeout: Math.min(pageMs, remaining()) }); } catch { last += '; the next destination document did not finish loading'; }
   }
   await pause(Math.min(100, remaining()), undefined, { signal: bounded }).catch(() => {});
  }
 } catch {
  // The Chromium process log is collected by the caller. Playwright's call
  // errors may contain the private owner link, so only report the failed phase.
 } finally {
  if (!stopped && !bounded.aborted && !browser?.isConnected()) stopped = browser ? 'Chromium disconnected' : 'Chromium launch failed';
  observedAt = elapsed();
  bounded.removeEventListener('abort', close);
  await browser?.close().catch(() => {});
 }
 signal.throwIfAborted();
 const client = `Phase: ${phase}. Exchange HTTP ${exchangeStatus ?? 'unobserved'}. Client: ${lastState?.readyState ?? 'unobserved'} document, scripts=${lastState?.scripts ?? 'unknown'}, pageErrors=${pageErrors}, failedAssets=${failedAssets}, httpAssetErrors=${httpAssetErrors}${lastState ? `, last DOM read at ${lastState.elapsed} ms` : ''}`;
 return { destination: name(destination), last, client, stopped, observedAt, exchanged };
}
