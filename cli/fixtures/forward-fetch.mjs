// Preloaded (--import) into every process of a test's `rer business run`: each fetch that is not to loopback goes to the
// test's fake Cloudflare account (renewal-edge.mjs) instead of the network, as one JSON envelope.
const real = globalThis.fetch, target = process.env.RER_TEST_PROVIDER_EDGE;
const encode = async body => {
 if (body === undefined || body === null) return null;
 if (typeof body === 'string') return { text: body };
 if (body instanceof FormData) return { form: await Promise.all([...body.entries()].map(async ([name, value]) => typeof value === 'string' ? { name, text: value }
  : { name, filename: value.name, type: value.type, base64: Buffer.from(await value.arrayBuffer()).toString('base64') })) };
 return { base64: Buffer.from(body instanceof ArrayBuffer ? new Uint8Array(body) : body).toString('base64') };
};
if (target) globalThis.fetch = async (input, init = {}) => {
 const url = new URL(input instanceof Request ? input.url : input);
 if (url.hostname === '127.0.0.1') return real(input, init);
 const headers = init.headers instanceof Headers ? Object.fromEntries(init.headers) : init.headers ?? {};
 const answer = await real(target, { method: 'POST', signal: init.signal, body: JSON.stringify({ url: String(url), method: init.method ?? 'GET', redirect: init.redirect, headers, body: await encode(init.body) }) });
 const reply = await answer.json();
 if (reply.lost) throw new TypeError('fetch failed');
 return new Response([101, 204, 205, 304].includes(reply.status) ? null : Buffer.from(reply.base64, 'base64'), { status: reply.status, headers: reply.headers });
};
