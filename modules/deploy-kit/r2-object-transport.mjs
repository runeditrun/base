import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';

// The API base the run's other Cloudflare requests reach: CLOUDFLARE_API_BASE_URL, or on managed hosting (a bz_cf_
// lease) the platform's proxy, else Cloudflare's own.
export function apiBase(env) {
  if (env.CLOUDFLARE_API_BASE_URL) return new URL(env.CLOUDFLARE_API_BASE_URL);
  if (env.RER_MANAGED_CLOUDFLARE_ORIGIN && /^bz_cf_/.test(env.CLOUDFLARE_API_TOKEN ?? '')) return new URL('/api/business/managed-cloudflare', env.RER_MANAGED_CLOUDFLARE_ORIGIN);
  return new URL('https://api.cloudflare.com/client/v4');
}

// fetch normalizes dot segments, even percent-encoded ones. Object keys are
// opaque: send the validated account path (/client/v4/accounts/...) verbatim through Node's HTTP client, under the
// run's API base. This transport never follows redirects.
export function deleteR2Object(path, {headers, signal}, env = process.env) {
  const base = apiBase(env);
  const client = base.protocol === 'http:' ? http : https;
  return new Promise((resolve, reject) => {
    const request = client.request({hostname:base.hostname, port:base.port || (client === http ? 80 : 443),
      path:base.pathname.replace(/\/$/, '') + path.replace(/^\/client\/v4/, ''), method:'DELETE', headers, signal}, response => {
      try {
        const empty = [204,205,304].includes(response.statusCode);
        if (empty) response.resume();
        resolve(new Response(empty ? null : Readable.toWeb(response), {status:response.statusCode, headers:response.headers}));
      } catch (error) { response.destroy(); reject(error); }
    });
    request.on('error', reject);
    request.end();
  });
}
