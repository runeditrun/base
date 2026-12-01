import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { dirname } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// A download that is still moving is never cut: curl gives up only when nothing
// arrives for stallSeconds (a slow proxy moved Node's 50 MB in 46 s to 4 min in
// one Codex workspace, past the old 60 s cap on the whole transfer), and the
// caller's own limit bounds the whole acquisition.
export const stallSeconds = 60;
export const totalSeconds = 900;

const MB = 1024 * 1024;
const size = bytes => bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${bytes} bytes`;
// A proxy as the error names it: scheme, host and port, never a user or password in the variable.
const shown = proxy => { const url = URL.parse(proxy.includes('://') ? proxy : `http://${proxy}`); return url ? `${url.protocol}//${url.host}` : 'the configured proxy'; };
const bypassed = (host, list) => list.split(',').map(entry => entry.trim().replace(/^\*?\./, '')).filter(Boolean).some(entry => entry === '*' || host === entry || host.endsWith(`.${entry}`));
const tls = new Set([35, 51, 53, 54, 58, 59, 60, 64, 66, 77, 80, 82, 83, 90, 91]);

/** One plain line naming why curl could not fetch URL: DNS, proxy refused, connection, TLS, HTTP status, stall or disk.
 * TUNNEL and STATUS are curl's %{http_connect} and %{http_code}: with --fail, curl words a proxy's refusal of the tunnel
 * and the origin's own error status alike. */
function transportCause(code, said, url, proxy, received, tunnel, status) {
 const host = new URL(url).host, via = proxy ? ` through the proxy ${proxy}` : '';
 if (tunnel >= 300) return `Proxy refused: ${proxy ?? 'the proxy'} would not open a tunnel to ${host} (HTTP ${tunnel}) (curl ${code}). Allow ${host} through that proxy.`;
 if (status >= 400) return `HTTP ${status} from ${host}${via} for ${url} (curl ${code}).`;
 if (code === 5) return `DNS: the proxy host in ${proxy} could not be resolved (curl ${code}). Correct HTTPS_PROXY/HTTP_PROXY or unset it.`;
 if (code === 6) return `DNS: ${host} could not be resolved (curl ${code}). This computer has no working name lookup for it.`;
 if (code === 7) return proxy ? `Proxy refused: ${proxy} refused or dropped the connection (curl ${code}). Start that proxy or correct HTTPS_PROXY/HTTP_PROXY.` : `Connection refused: ${host} could not be reached (curl ${code}).`;
 if (code === 47) return `${host}${via} answered ${url} with a redirect, which rer does not follow (curl ${code}).`;
 if (tls.has(code)) return `TLS: the secure connection to ${host}${via} failed: ${said || 'no detail'} (curl ${code}).`;
 if (code === 28) return /too slow/i.test(said) ? `Stalled: nothing arrived from ${host}${via} for ${stallSeconds} s after ${size(received)} (curl ${code}).` : `Timed out reaching ${host}${via}: ${said || 'no detail'} (curl ${code}).`;
 if (code === 23) return `Disk: the download could not be written (curl ${code}).`;
 return `The download from ${host}${via} failed: ${said || 'no detail'} (curl ${code}).`;
}

const diskCodes = new Set(['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EMFILE']);

// The installer already requires curl. Its proxy support works on the oldest
// pinned Node too, without depending on the host's fetch or Corepack.
export async function downloadRuntimeFile(url, destination, limit, signal, env = process.env) {
 const http = env.http_proxy ?? env.HTTP_PROXY ?? '';
 const https = env.https_proxy ?? env.HTTPS_PROXY ?? http;
 const noProxy = env.no_proxy ?? env.NO_PROXY ?? '';
 const target = new URL(url), chosen = target.protocol === 'https:' ? https : http;
 const proxy = chosen && !bypassed(target.hostname, noProxy) ? shown(chosen) : undefined;
 const child = spawn('curl', [
  '--disable', '--fail', '--silent', '--show-error', '--globoff', '--location', '--max-redirs', '0',
  '--connect-timeout', '30', '--speed-limit', '1', '--speed-time', String(stallSeconds),
  '--proto', '=http,https', '--write-out', '%{stderr}rer-status %{http_connect} %{http_code}\n', '--url', url,
 ], {
  env: { ...env, http_proxy: http, https_proxy: https, no_proxy: noProxy },
  stdio: ['ignore', 'pipe', 'pipe'], signal,
 });
 let said = '', bytes = 0;
 child.stderr.setEncoding('utf8').on('data', text => { if (said.length < 4096) said += text; });
 const closed = new Promise((resolve, reject) => {
  let failure;
  child.once('error', error => { failure = error; });
  child.once('close', code => {
   if (code === 0 && !failure) return resolve();
   if (failure?.code === 'ENOENT') return reject(Error('curl is required to download the project runtime.'));
   if (failure) return reject(failure);
   const [, tunnel = 0, status = 0] = /^rer-status (\d+) (\d+)$/m.exec(said)?.map(Number) ?? [];
   const last = said.replace(/^rer-status .*$/m, '').trim().split(/\r?\n/).pop()?.replace(/^curl: \(\d+\)\s*/, '') ?? '';
   reject(Error(transportCause(code, last, url, proxy, bytes, tunnel, status)));
  });
 });
 const bounded = new Transform({ transform(chunk, encoding, callback) {
  bytes += chunk.length;
  callback(bytes > limit ? Error('The runtime download exceeds its size limit.') : null, chunk);
 } });
 const written = pipeline(child.stdout, bounded, createWriteStream(destination, { flags: 'wx', mode: 0o600 }), { signal });
 written.catch(() => child.kill());
 const [fetched, stored] = await Promise.allSettled([closed, written]);
 if (child.exitCode === null && child.signalCode === null) child.kill();
 // A full or unwritable disk is the cause even when curl then fails on its closed output.
 if (stored.status === 'rejected' && diskCodes.has(stored.reason?.code)) throw Object.assign(Error(`Disk: ${dirname(destination)} could not be written (${stored.reason.code}${stored.reason.code === 'ENOSPC' ? ', no space left' : ''}) after ${size(bytes)}.`), { received: bytes });
 if (signal?.aborted) throw Object.assign(signal.reason instanceof Error ? signal.reason : Error('The runtime download was stopped.'), { received: bytes });
 if (fetched.status === 'rejected') throw Object.assign(fetched.reason, { received: bytes });
 if (stored.status === 'rejected') throw Object.assign(stored.reason, { received: bytes });
}
