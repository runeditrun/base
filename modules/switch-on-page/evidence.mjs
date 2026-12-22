// Reads the evidence file of the public skill compare-replies, as it is. What it takes, refuses and means by each value
// follows skills/compare-replies/replies_evidence.py in runeditrun/agent-harness: change this file when that one does.
import { addresses } from './match.mjs';

const hour = 3_600_000, limit = 2_000_000;
const threeWay = ['yes', 'no', 'unknown'], kinds = ['real', 'test', 'unknown'], judgments = ['same', 'partly', 'different', 'unknown'];
const actions = ['reply', 'send', 'do', 'pass', 'hold', 'nothing', 'unknown'];
const parts = { prospect: 'sales', subscriber: 'letters', customer: 'customers' };
const facts = ['recorded', 'attempted', 'held', 'delivered'];

const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : null;
const words = value => typeof value === 'string' && value.trim() ? value.trim() : null;
/** A JSON number is a name too: the first conversation of a desk is often 1. */
const name = value => value === null || value === undefined ? null : words(String(value));

/** `at` and `until` are the first and last moment a date can mean: a day alone may be a day anywhere on earth. */
function when(value) {
  if (value === null || value === undefined || value === '' || value === 'unknown') return null;
  const [, date, clock, minutes, zone] = (typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:[.,]\d+)?)?)(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/.exec(value.trim())) || [];
  const midnight = date && !date.startsWith('0000') ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) throw Error('not a date or time');
  if (!clock) return { at: midnight - 14 * hour, until: midnight + 36 * hour, day: date };
  if (!zone) throw Error('a clock time without its zone has no place in time');
  const seconds = Number(clock.slice(6).replace(',', '.') || 0), offset = zone === 'Z' ? 0 : Number(`${zone[0]}1`) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
  const at = Math.floor(midnight + (Number(clock.slice(0, 2)) * 60 + Number(minutes) - offset) * 60_000 + seconds * 1000);
  return { at, until: at, day: null };
}

function choice(value, allowed, where, problems) {
  if (value === null || value === undefined || value === '') return 'unknown';
  const said = value === true ? 'yes' : value === false ? 'no' : value;
  if (allowed.includes(said)) return said;
  problems.push(`${where}: not one of ${allowed.join(', ')}`);
  return 'unknown';
}

/** One text or a list of them, as a list. */
function lines(value, where, problems) {
  const list = Array.isArray(value) ? value : [value ?? null];
  if (list.some(item => item !== null && typeof item !== 'string')) { problems.push(`${where}: text, or a list of texts`); return []; }
  return list.map(words).filter(Boolean);
}

/** One person unless a list is given its size; null where the size is not known. */
function people(value, where, problems) {
  if (value === null || value === undefined || value === '') return 1;
  if (value === 'unknown') return null;
  if (Number.isInteger(value) && value >= 1) return value;
  problems.push(`${where}: a whole number of people, 1 or more, 'unknown', or left out for one person`);
  return 1;
}

/** Text fields given as something else, which the page leaves out and names. */
const leftOut = (raw, mine, actual) => [
  ...['from', 'customer_words', 'kind_why', 'same_note', 'collides_why', 'gaps'].map(key => [key, raw[key]]),
  ...['words', 'to', 'why'].map(key => [`mine.${key}`, mine[key]]), ...['words', 'by', 'note'].map(key => [`actual.${key}`, actual[key]]),
].filter(([, value]) => value !== null && value !== undefined && typeof value !== 'string').map(([key]) => key);

function readTurn(raw, where, readScripts, problems) {
  const mine = object(raw.mine) ?? {}, actual = object(raw.actual) ?? {}, say = text => problems.push(`${where}${text}`);
  const dated = (value, field) => { try { return when(value); } catch (error) { say(` ${field}: ${error.message}. Give a time with its zone (2026-12-18T09:14:00Z), a date alone, or null`); return null; } };
  const thread = name(raw.thread), turn = name(raw.turn);
  if (!thread || !turn) say(': "thread" and "turn" name the conversation and the message in it, as the source names them');
  for (const key of ['desk', 'source']) if (raw[key] !== null && raw[key] !== undefined && typeof raw[key] !== 'string') say(` ${key}: text, or left out`);
  const outbound = raw.outbound === null || raw.outbound === undefined || raw.outbound === '' ? null : raw.outbound;
  if (outbound !== null && !Object.keys(parts).includes(outbound)) say(` outbound: not one of ${Object.keys(parts).join(', ')}`);
  if (!actions.includes(mine.action)) say(` mine.action: not one of ${actions.join(', ')}`);
  if (['reply', 'send'].includes(mine.action) && !words(mine.words)) say(` mine.words: a ${mine.action} carries the words it would have sent`);
  if (mine.action === 'unknown' && !words(mine.why)) say(' mine.why: an unknown says why the history available cannot settle it');
  const happened = Object.fromEntries(facts.map(fact => [fact, choice(actual[fact], threeWay, `${where} actual.${fact}`, problems)]));
  const collidesWhy = words(raw.collides_why), given = choice(raw.collides, threeWay, `${where} collides`, problems);
  const source = words(raw.source), size = people(mine.people, `${where} mine.people`, problems);
  // Nobody wrote in for an outbound message, so a reply there is a send.
  const action = outbound && mine.action === 'reply' ? 'send' : mine.action;
  const receivedAt = dated(raw.received_at, 'received_at'), sendAt = dated(mine.would_send_at, 'mine.would_send_at');
  dated(mine.drafted_at, 'mine.drafted_at');
  return {
    desk: words(raw.desk) ?? source ?? '', source, thread, turn, outbound, part: outbound ? parts[outbound] : 'support',
    received: receivedAt, sendAt: sendAt ?? receivedAt, from: words(raw.from), customer: words(raw.customer_words),
    kind: choice(raw.kind, kinds, `${where} kind`, problems), kindWhy: words(raw.kind_why),
    seen: choice(raw.seen_answer_first, threeWay, `${where} seen_answer_first`, problems),
    action, goesOut: ['reply', 'send'].includes(action), words: words(mine.words), to: words(mine.to), why: words(mine.why),
    // One message to a list is no person, whatever the size of the list. A reply goes to whoever wrote.
    people: size, list: size !== 1 && action !== 'reply' && (outbound !== null || action === 'send'),
    actual: { ...happened, words: words(actual.words), by: words(actual.by), note: words(actual.note), when: dated(actual.at, 'actual.at') },
    same: choice(raw.same, judgments, `${where} same`, problems), sameNote: words(raw.same_note),
    // A yes or no that rests on nothing read is not known: nothing loaded is not nothing sent.
    collides: given !== 'unknown' && !collidesWhy && !readScripts ? 'unknown' : given, unfounded: given !== 'unknown' && !collidesWhy && !readScripts,
    collidesWhy, gaps: words(raw.gaps), leftOut: leftOut(raw, mine, actual),
    sender: addresses(raw.from), recipient: addresses(mine.to),
  };
}

/** Checks one evidence file and gives its messages. Every problem is named at once, by place only. */
export function readEvidence(value, file, Refused) {
  const problems = [], place = `File ${file}`, text = JSON.stringify(value);
  if (Buffer.byteLength(text) > limit) throw new Refused(`${place}: the evidence holds more than ${limit} bytes. Split it into two files.`);
  if (/(?<!\\)(?:\\\\)*\\ud[89a-f]/.test(text)) throw new Refused(`${place}: the evidence holds half a character (a lone \\u escape), so its export cut one. Export it again.`);
  const read = lines(value.scripts_read, `${place}, scripts_read`, problems), needs = lines(value.needs_from_owner, `${place}, needs_from_owner`, problems);
  lines(value.keep_local, `${place}, keep_local`, problems);
  for (const edge of ['from', 'to']) try { when(object(value.window)?.[edge]); } catch (error) { problems.push(`${place}, window.${edge}: ${error.message}`); }
  const turns = value.turns.map((raw, index) => {
    const where = `${place}, turn ${index + 1}`;
    if (object(raw)) return { ...readTurn(raw, where, read.length > 0, problems), place: where };
    problems.push(`${where}: each turn is an object`);
  });
  if (!turns.length) problems.push(`${place}: no turns`);
  if (problems.length) throw new Refused(problems.join('\n'));
  return { readNote: words(value.read_note), scriptsRead: read, needs, turns };
}

/** The messages of every file given. The same message named twice is refused, as the skill does within one file. */
export function joinEvidence(files, Refused) {
  if (!files.length) return null;
  const turns = files.flatMap(file => file.turns), seen = new Map();
  for (const { desk, thread, turn, place } of turns) {
    const key = JSON.stringify([desk, thread, turn]);
    if (seen.has(key)) throw new Refused(`${place}: the same desk, thread and turn as ${seen.get(key)}. Enter each message once.`);
    seen.set(key, place);
  }
  return { turns, needs: files.flatMap(file => file.needs), readNotes: files.map(file => file.readNote).filter(Boolean), scriptsRead: files.flatMap(file => file.scriptsRead) };
}
