import { readFile } from 'node:fs/promises';
import { configureBranding } from '../modules/operator-auth/branding.mjs';
import { deliveryDeclarationSources } from './delivery-declarations.mjs';
import { deployAgain } from './deploy-inputs.mjs';
import { RerError } from './errors.mjs';
import { contained } from './project.mjs';

export async function deployEntryPaths({ root, declaration, adapter, setupManifest }) {
 const appSurfaces = declaration.surfaces?.app ? [declaration.surfaces.app] : [];
 for (const [path, select] of deliveryDeclarationSources) {
  let bytes;
  try { bytes = await readFile(await contained(root, path, { optional: true }), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  const app = select(JSON.parse(bytes))?.surfaces?.app;
  if (app) appSurfaces.push(app);
 }
 const claim = setupManifest?.steps?.find(step => step.type === 'owner-claim');
 const baseAuth = adapter.ownerBootstrap || (claim && (claim.path ?? adapter.hooks?.owner?.path ?? '/auth/bootstrap') === '/auth/bootstrap');
 const signIn = appSurfaces.find(app => app.signIn?.path !== undefined)?.signIn.path ?? declaration.signInPath ?? adapter.signInPath;
 const app = appSurfaces.find(app => app.path !== undefined)?.path ?? declaration.appPath;
 const paths = [signIn ?? (baseAuth ? configureBranding().signInPath : undefined), app ?? (baseAuth ? '/app' : undefined)].filter(path => path !== undefined);
 return [...new Set(paths.length ? paths : ['/'])];
}

export async function checkHostedEntry({ origin, paths, options, signal, redact = String, pages, verb = 'deploy', fetch = globalThis.fetch }) {
 if (!origin) return; // Service-binding-only Workers have no browser destination.
 const fail = message => new RerError('command_failed', redact(verb === 'deploy' ? `Deploy smoke failed: ${message}. The Worker remains deployed. Fix the cause and run ${deployAgain(options)} again.` : `${message}.`), 1);
 for (const path of paths) {
  let url = typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') ? URL.parse(path, origin) : null;
  if (url?.origin !== origin || url.username || url.password) throw fail('the declared entry path must be a same-origin browser path');
  const timeout = AbortSignal.timeout(10_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  // Follow the browser through local redirects only. In particular, an app
  // redirect to its sign-in route must not hide a 500 at that route.
  for (let redirects = 0; redirects <= 5; redirects++) {
   const address = url.origin + url.pathname;
   let response;
   try {
    response = await fetch(url, { method: 'GET', redirect: 'manual', credentials: 'omit', signal: requestSignal,
     headers: { Accept: 'text/html', 'Cache-Control': 'no-cache' } });
   } catch {
    signal?.throwIfAborted();
    throw fail(`GET ${address} did not answer`);
   }
   const { status, headers } = response;
   const location = headers.get('location');
   const next = [301, 302, 303, 307, 308].includes(status) && location ? URL.parse(location, url) : null;
   const local = next?.origin === origin && !next.username && !next.password;
   // The check never needs the body; `pages` (rer smoke) keeps the page each path ends on.
   // A body read or cancellation cannot mask an HTTP failure.
   if (pages && !local && status < 500) pages.set(path, { url: address, status, text: await pageText(response) });
   else await response.body?.cancel().catch(() => {});
   if (status >= 500 && status < 600) throw fail(`GET ${address} returned HTTP ${status}`);
   if (!local) break;
   if (redirects === 5) throw fail(`GET ${address} returned HTTP ${status} after too many same-origin redirects`);
   url = next;
  }
 }
}

// At most 512 KiB of a page's text; what arrived before a broken body still counts.
async function pageText(response) {
 const reader = response.body?.getReader(), chunks = [];
 let size = 0;
 try {
  while (reader && size < 512 * 1024) {
   const { done, value } = await reader.read();
   if (done) break;
   chunks.push(value); size += value.byteLength;
  }
 } catch { /* keep what arrived */ }
 finally { reader?.cancel().catch(() => {}); }
 return new TextDecoder().decode(Buffer.concat(chunks));
}
