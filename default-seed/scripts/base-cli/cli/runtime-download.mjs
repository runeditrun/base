import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// The installer already requires curl. Its proxy support works on the oldest
// pinned Node too, without depending on the host's fetch or Corepack.
export async function downloadRuntimeFile(url, destination, limit, signal, env = process.env) {
 const http = env.http_proxy ?? env.HTTP_PROXY ?? '';
 const https = env.https_proxy ?? env.HTTPS_PROXY ?? http;
 const child = spawn('curl', [
  '--disable', '--fail', '--silent', '--globoff', '--location', '--max-redirs', '0',
  '--proto', '=http,https', '--url', url,
 ], {
  env: { ...env, http_proxy: http, https_proxy: https, no_proxy: env.no_proxy ?? env.NO_PROXY ?? '' },
  stdio: ['ignore', 'pipe', 'ignore'], signal,
 });
 const closed = new Promise((resolve, reject) => {
  let failure;
  child.once('error', error => { failure = error; });
  child.once('close', code => {
   if (code === 0 && !failure) resolve();
   else reject(failure?.code === 'ENOENT' ? Error('curl is required to download the project runtime.') : Error('The runtime download failed. Check the connection and registry or proxy settings.'));
  });
 });
 let bytes = 0;
 const bounded = new Transform({ transform(chunk, encoding, callback) {
  bytes += chunk.length;
  callback(bytes > limit ? Error('The runtime download exceeds its size limit.') : null, chunk);
 } });
 try {
  await Promise.all([closed, pipeline(child.stdout, bounded, createWriteStream(destination, { flags: 'wx', mode: 0o600 }), { signal })]);
 } finally {
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await closed.catch(() => {});
 }
}
