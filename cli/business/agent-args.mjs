import { readFile } from 'node:fs/promises';
import { aliases } from './agent-table.mjs';
import { readArgsFile } from './agent-args-file.mjs';

const booleans = new Set(['json', 'wait', 'publish', 'help']);
const numbers = new Set(['timeout', 'interval']);
export class Usage extends Error {}

const snake = flag => flag.replaceAll('-', '_');
// The kebab-case spelling to offer for a refused flag name, when its lower-cased form is one.
function kebab(written) {
 const flag = written.toLowerCase().replaceAll('_', '-');
 return /^[a-z][a-z0-9-]{0,40}$/.test(flag) ? ` Use --${flag}.` : '';
}
// A value that starts like JSON is sent as JSON; @FILE reads a JSON (or text) file. Anything else is text.
async function value(flag, text) {
 let source = text;
 if (text.startsWith('@')) {
  try { source = (await readFile(text.slice(1), 'utf8')).trim(); } catch { throw new Usage(`Could not read ${text.slice(1)} for --${flag}.`); }
  if (!/^[[{]/.test(source)) return source;
 }
 if (!/^[[{]/.test(source)) return source;
 try { return JSON.parse(source); } catch { throw new Usage(`--${flag} is not valid JSON.`); }
}

/** Flags and bare words to { arguments, control, positional }. Flags become arguments (kebab-case to snake_case; --snake_case is the same flag); --json,
 * --wait, --publish, --timeout SECONDS and --interval SECONDS steer rer itself; --args JSON adds a whole arguments object, and
 * --args-file PATH (or - for stdin) reads that object from an owner-only file so its values never sit on a command line. */
export async function parseArguments(args, { sender = false } = {}) {
 const control = {}, named = {}, words = [];
 for (let index = 0; index < args.length; index++) {
  const token = args[index];
  if (token === '-h') { control.help = true; continue; }
  if (!token.startsWith('--') || token === '--') { words.push(token); continue; }
  const [written, inline] = token.slice(2).split(/=(.*)/s, 2);
  const flag = written.replaceAll('_', '-');
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(flag)) throw new Usage(`Unknown flag ${token.slice(0, 40)}.${kebab(written)}`);
  if (booleans.has(flag)) { control[flag] = true; continue; }
  const text = inline ?? args[++index];
  if (sender && flag === 'env-file') {
   if (!text || (inline === undefined && text.startsWith('--'))) throw new Usage('--env-file requires a private file path.');
   if (control.envFile !== undefined) throw new Usage('Repeated flag --env-file.');
   control.envFile = text;
   continue;
  }
  if (flag === 'args-file') {
   if (text === undefined || inline === undefined && text.startsWith('--')) throw new Usage('A value is required for --args-file: a file path, or - for stdin.');
   if (Object.hasOwn(control, 'argsFile')) throw new Usage('Repeated flag --args-file.');
   control.argsFile = text;
   continue;
  }
  if (text === undefined || inline === undefined && text.startsWith('--')) throw new Usage(`A value is required for --${flag}.`);
  const target = numbers.has(flag) ? control : named;
  const key = numbers.has(flag) ? flag : snake(flag);
  if (Object.hasOwn(target, key)) throw new Usage(`Repeated flag --${flag}.`);
  if (numbers.has(flag)) {
   const number = Number(text);
   if (!Number.isFinite(number) || number <= 0 || number > 86400) throw new Usage(`--${flag} takes a number of seconds.`);
   control[flag] = number;
  } else named[key] = await value(flag, text);
 }
 const { args: inlineWhole, ...rest } = named;
 if (control.argsFile !== undefined && inlineWhole !== undefined) throw new Usage('Arguments are given both by --args and by --args-file. Use one.');
 let whole = inlineWhole;
 if (control.argsFile !== undefined) {
  try { whole = JSON.parse(await readArgsFile(control.argsFile, { Usage })); } catch (error) {
   if (error instanceof Usage) throw error;
   throw new Usage(`${control.argsFile === '-' ? 'stdin' : control.argsFile} is not valid JSON for --args-file.`);
  }
  delete control.argsFile;
 }
 if (whole !== undefined && (whole === null || typeof whole !== 'object' || Array.isArray(whole))) throw new Usage('--args and --args-file take a JSON object.');
 for (const key of Object.keys(whole ?? {})) if (Object.hasOwn(rest, key)) throw new Usage(`${key} is given both as a flag and in --args or --args-file.`);
 return { arguments: { ...whole, ...rest }, control, words };
}

/** Put the bare words into the row's positional argument: free text for a sentence, exactly one word for an identifier. */
export function place(row, parsed) {
 const { words } = parsed, into = row.positional;
 if (!words.length) return parsed.arguments;
 if (!into) throw new Usage(`Unexpected word "${words[0].slice(0, 40)}". Pass values as --flag VALUE.`);
 if (Object.hasOwn(parsed.arguments, into)) throw new Usage(`${into} is given both as a flag and as words.`);
 if (into !== 'intent' && words.length > 1) throw new Usage(`Expected one ${into.replaceAll('_', '-')}, got ${words.length} words.`);
 return { ...parsed.arguments, [into]: words.join(' ') };
}

/** A short flag goes to the argument the called tool declares under that name; only when the tool declares the long name
 * and not the short one (`--app` on a tool that takes installation_id) does it become the long name. */
export function alias(argumentsObject, declared) {
 const out = { ...argumentsObject };
 for (const [short, long] of Object.entries(aliases)) {
  if (!Object.hasOwn(out, short) || declared.has(short) || !declared.has(long)) continue;
  if (Object.hasOwn(out, long)) throw new Usage(`${long} is given both as --${short} and as ${long}.`);
  out[long] = out[short];
  delete out[short];
 }
 return out;
}

export function missing(row, argumentsObject) {
 return (row.required ?? []).filter(name => argumentsObject[name] === undefined);
}
