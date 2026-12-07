import { StringDecoder } from 'node:string_decoder';

// File-backed device credentials stay in memory only. Use the same encodings
// for server diagnostics, MCP/agent results and scoped command output.
const deviceCredentials = new Set();
export const rememberDeviceCredential = secret => { deviceCredentials.add(secret); return secret; };
export const deviceCredentialValues = () => [...deviceCredentials];
export const maskDeviceText = text => commandMask(deviceCredentialValues()).text(String(text));

/** Keep a possible credential prefix across writes; neither chunk boundaries nor EOF release it. */
export function commandMask(values, output) {
 let secrets = [];
 function add(...values) {
  const encoded = values.filter(value => typeof value === 'string' && value).flatMap(value =>
   [value, encodeURIComponent(value), Buffer.from(value).toString('hex'), Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64url')]);
  secrets = [...new Set([...secrets, ...encoded])].sort((a, b) => b.length - a.length);
 }
 add(...values);
 const decoder = new StringDecoder('utf8');
 let pending = '';
 function replace(text) { for (const secret of secrets) text = text.split(secret).join('[credential]'); return text; }
 function write(chunk) {
  pending += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  let held = 0;
  for (const secret of secrets) for (let count = Math.min(secret.length - 1, pending.length); count > held; count--)
   if (pending.endsWith(secret.slice(0, count))) { held = count; break; }
  let boundary = pending.length - held;
  // A longer credential can begin with an older, complete credential. Keep
  // their original bytes until the following chunk disambiguates the match.
  if (held) for (const secret of secrets) {
   const start = pending.lastIndexOf(secret, boundary - 1);
   if (start >= 0 && start < boundary && start + secret.length > boundary) boundary = start;
  }
  const ready = replace(pending.slice(0, boundary));
  pending = pending.slice(boundary);
  if (ready) output.write(ready);
 }
 return { add, write, end() { pending = replace(pending + decoder.end()); if (pending) output.write('[credential]'); pending = ''; },
  text: replace };
}
