import { open } from 'node:fs/promises';
import { readDevKey } from '../../cli/dev-identity.mjs';
import { createRedaction, credentialValues } from '../../onboarding/redaction.mjs';

// The generated key is not in the launcher's environment. Setup may create it
// after capture begins, so register it before each queued write until it exists.
export function launchRedaction(root, { mask, env = process.env } = {}) {
 const redaction = createRedaction({ mask, wrappedSecrets: true });
 redaction.addSecrets(credentialValues(env));
 let key;
 const clean = value => typeof value === 'string' ? redaction.redact(value)
  : Array.isArray(value) ? value.map(clean)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, item]) => [redaction.redact(name), clean(item)])) : value;
 return {
  ...redaction, clean,
  async refresh() { if (!key) { key = await readDevKey(root); if (key) redaction.addSecrets([key]); } },
 };
}

// Bound the tail after streaming redaction, so truncation cannot discard the
// credential label while retaining its value, or expose a split private key.
export async function captureStderr(root, env, write = () => {}) {
 const redaction = launchRedaction(root, { mask: '[redacted]', env });
 // A malformed checkout key must not suppress the launcher's own refusal.
 await redaction.refresh().catch(() => {});
 let first, firstError, partial = '', tail = '';
 const remember = line => {
  const message = line.trim();
  if (!message) return;
  first ??= message;
  if (/^(?:\w*Error(?: \[[^\]]+\])?:|\[ERROR\]|ERR_[A-Z_]+\b)/i.test(message)) firstError ??= message;
 };
 const stream = redaction.stream(text => {
  if (!firstError) {
   const lines = (partial + text).split('\n');
   partial = lines.pop().slice(0, 32768);
   for (const line of lines) remember(line);
  }
  tail = (tail + text).slice(-32768);
  write(text);
 });
 return {
  write: chunk => stream.write(chunk),
  firstLine: () => firstError ?? first ?? '',
  end() { stream.end(); remember(partial); return tail.trimEnd().split('\n').slice(-40).join('\n'); },
 };
}

// Both server streams and preparation output pass here before reaching disk.
// JSON is redacted by value, preserving parseable progress events.
export async function captureFile(root, path, { env } = {}) {
 const redaction = launchRedaction(root, { env }), file = await open(path, 'a', 0o600);
 let queued = Promise.resolve(), writes = Promise.resolve();
 const append = text => { writes = writes.then(() => file.appendFile(text)); void writes.catch(() => {}); };
 const stream = redaction.stream(append);
 const queue = action => { queued = queued.then(async () => { await redaction.refresh(); action(); }); void queued.catch(() => {}); };
 return {
  write(text) { queue(() => stream.write(text)); },
  line(text) {
   let event; try { event = JSON.parse(text); } catch {}
   if (event && typeof event === 'object') queue(() => stream.write(JSON.stringify(redaction.clean(event)) + '\n'));
   else queue(() => stream.write(text + '\n'));
  },
  async close() { try { await queued; stream.end(); await writes; } finally { await file.close(); } },
 };
}
