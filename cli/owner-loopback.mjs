// Chromium starts a public IPv6 reachability probe even for an IP literal.
// In a local readiness browser keep its resolver closed, including speculative
// connections. Send the page's HTTP requests directly to the literal address.
export function loopbackEntry(entry) {
 return entry.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(entry.hostname);
}
export const localResolverRule = '--host-resolver-rules=MAP * ^NOTFOUND';

export async function routeLoopback(page, origin, signal) {
 // Playwright's context.route only handles the first request of a redirect
 // chain. Check every hop before sending any cookies or request body.
 const session = await page.context().newCDPSession(page);
 const closed = new AbortController();
 page.once('close', () => closed.abort());
 const lifetime = AbortSignal.any([signal, closed.signal]);
 session.on('Fetch.requestPaused', async ({ requestId, request }) => {
  try {
   const url = new URL(request.url);
   if (url.origin !== origin) throw Error('Outside the owner origin');
   const body = request.postDataEntries
    ? Buffer.concat(request.postDataEntries.map(part => Buffer.from(part.bytes, 'base64')))
    : request.postData;
   if (request.hasPostData && body === undefined) throw Error('Incomplete request body');
   const response = await fetch(url, {
    signal: lifetime, redirect: 'manual', method: request.method, headers: request.headers, body,
   });
   // fetch has decoded the body. Chromium handles the original status, cookies
   // and Location, and still owns navigation and rendering.
   const responseHeaders = [];
   for (const [name, value] of response.headers) {
    if (!['connection', 'transfer-encoding', 'content-encoding', 'content-length'].includes(name))
     responseHeaders.push({ name, value });
   }
   await session.send('Fetch.fulfillRequest', {
    requestId, responseCode: response.status, responseHeaders,
    body: Buffer.from(await response.arrayBuffer()).toString('base64'),
   });
  } catch {
   // Never return synthetic content or disclose a private request in an error.
   await session.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {}); // Page closed.
  }
 });
 await session.send('Fetch.enable', { patterns: [{ urlPattern: 'http://*' }, { urlPattern: 'https://*' }] });
}
