import { redact } from './errors.mjs';
import { refusalData } from './refusal.mjs';

const refusalHandled = new Set(['status', 'code', 'action', 'message']);
const scalar = value => value === null || ['string', 'number', 'boolean'].includes(typeof value);
export const clean = (value, limit = 300) => redact(typeof value === 'string' ? value : JSON.stringify(value)).replace(/\s+/g, ' ').trim().slice(0, limit);

/** Keep rows short and print long values once, from the same tool response. */
export function plain(tool, data) {
 const lines = [], details = [];
 function field(value, limit = 120) {
  // JSON preserves whitespace, including inside nested values. Escape terminal
  // controls and line separators that JSON itself leaves literal.
  const json = redact(JSON.stringify(value).replace(/[\x7f-\x9f\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
  // Keep simple strings bare. Quote literal references, escapes and significant whitespace.
  const bare = typeof value === 'string' && value.length > 0 && !value.startsWith('[')
   && !json.includes('\\') && value === value.trim().replace(/\s+/g, ' ');
  const text = bare ? json.slice(1, -1) : json;
  if (text.length <= limit) return text;
  details.push(json);
  return `[see #${details.length} below]`;
 }
 function item(object) {
  if (scalar(object) || Array.isArray(object)) return field(object, 300);
  return Object.entries(object).filter(([, value]) => value !== null && value !== undefined)
   .map(([key, value]) => `${field(key, Infinity)}=${field(value)}`).join('  ');
 }
 if (tool === 'installations.list' && Array.isArray(data.installations)) {
  if (!data.installations.length) return ['No apps are installed for this company yet.'];
  for (const app of data.installations) {
   const parts = [app.installation_id, app.app, app.name, app.state, app.version, app.app_url];
   lines.push(parts.filter(part => part !== undefined && part !== null).map(part => field(part)).join('  '));
  }
 } else for (const [key, value] of Object.entries(data)) {
  if (value === null || value === undefined) continue;
  const name = field(key, Infinity);
  if (Array.isArray(value)) {
   lines.push(value.length ? `${name}:` : `${name}: none`);
   for (const entry of value) lines.push(`  - ${item(entry)}`);
  }
  // A top-level value prints whole: an access_token cut short is no token.
  else lines.push(`${name}: ${scalar(value) ? field(value, Infinity) : item(value)}`);
 }
 if (details.length) {
  lines.push('Full values (JSON):');
  details.forEach((json, i) => lines.push(`  #${i + 1} ${json}`));
 }
 return lines.length ? lines : ['Done.'];
}

/** Why a tool refused, in words the person reading an agent's transcript can act on. */
export function refusalText(data, ownerPage) {
 data = refusalData(data);
 const message = data.message || null;
 if (data?.status === 'action_not_granted') {
  // The platform's own message names where this grant lives (Setup's tick for the move-in, say); the Computers page
  // is only the fallback when Business gave no reason.
  if (message) return message;
  const action = typeof data.action === 'string' ? clean(data.action, 80) : 'this action';
  return `The owner has not let this computer do "${action}". The owner grants it in Business, under Computers: ${ownerPage}`;
 }
 const code = typeof data?.code === 'string' ? ` (${clean(data.code, 80)})` : '';
 const extra = Object.entries(data).filter(([key]) => !refusalHandled.has(key)).map(([key, value]) => `\n${key}: ${clean(value, 500)}`).join('');
 return `Business refused: ${message ?? data?.status ?? 'no reason given'}${code}${extra}`;
}
