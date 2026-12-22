// One list of customer messages from HappyToHelp and from the agent's own notes, each message in it once.
import { address, alike } from './match.mjs';

const wouldOf = { reply: 'reply', send: 'send', do: 'act', pass: 'hold', hold: 'kept', nothing: 'none', unknown: 'unjudged' };
const stateOf = { answered_here: 'here', answered_outside: 'outside', not_answered: 'not_answered', unknown: 'unknown' };
const inHappyToHelp = note => /happy\s*to\s*help/i.test(`${note.desk} ${note.source ?? ''}`);

/** What the notes say happened, in HappyToHelp's own four answers. Facts that contradict each other settle nothing. */
function noteState({ recorded, delivered, words }) {
  if (recorded === 'yes') return 'answered_outside';
  return recorded === 'no' && delivered !== 'yes' && !words ? 'not_answered' : 'unknown';
}

/** The start of somebody's words, for a message that has no subject. */
export function opening(text) {
  const line = text?.replace(/\s+/g, ' ').trim();
  return !line ? null : line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

function fromTool(turn, requesters) {
  const listed = requesters.has(turn.conversation_id), who = requesters.get(turn.conversation_id);
  return {
    id: turn.message_id, conversation: `conversation:${turn.conversation_id}`, tool: turn, note: null,
    at: turn.created_at, until: turn.created_at, day: null, subject: turn.subject || null, customer: turn.customer,
    name: who?.name ?? null, email: who?.email ?? null, known: who?.email ? 'yes' : listed ? 'no address' : 'not given',
  };
}

/** A name with its addresses taken out, or null. */
export const nameIn = text => text?.replace(/[<("']*[^\s<>()[\]:;,"@]+@[^\s<>()[\]:;,"@]+[>)"']*/g, '').replace(/^[\s,"']+|[\s,"']+$/g, '') || null;

function fromNote(note) {
  const email = note.sender.length === 1 ? note.sender[0] : null;
  return {
    id: `note:${note.place}`, conversation: `note:${JSON.stringify([note.desk, note.thread])}`, tool: null, note,
    at: note.received?.at ?? null, until: note.received?.until ?? null, day: note.received?.day ?? null, subject: null, customer: note.customer,
    name: nameIn(note.from), email, known: email ? 'yes' : 'not given',
  };
}

/** What would have been done and what happened. HappyToHelp's own record counts where it has one: the owner sees it there. */
function decided(row) {
  const { tool, note } = row, manager = tool?.manager;
  const record = manager ? { would: manager.would, words: manager.reply, action: manager.action, needs: manager.needs }
    : note ? { would: wouldOf[note.action], words: note.words, action: note.why, needs: null } : { would: null, words: null, action: null, needs: null };
  return { ...row, ...record, state: record.would === null ? null : manager ? tool.actual.state : noteState(note.actual) };
}

function tally(rows) {
  const of = test => rows.filter(test).length;
  return {
    looked_at: rows.length, reply_outside: of(row => row.would === 'reply' && row.tool && row.state === 'answered_outside'),
    ...Object.fromEntries(Object.values(wouldOf).map(would => [would, of(row => row.would === would)])),
    ...Object.fromEntries(Object.entries(stateOf).map(([state, key]) => [key, of(row => row.state === state)])),
  };
}

function totalsOf(support, rows) {
  const looked = rows.filter(row => row.would), alone = rows.filter(row => !row.tool).length;
  if (!support) return { ...tally(looked), turns: alone, missing: 0, missingReplies: 0 };
  const recorded = looked.filter(row => row.tool?.manager), added = tally(looked.filter(row => !row.tool?.manager));
  const missing = Math.max(0, support.totals.looked_at - recorded.length), told = missing ? support.totals : tally(recorded);
  return {
    ...Object.fromEntries(Object.entries(added).map(([key, amount]) => [key, amount + (told[key] ?? 0)])),
    turns: Math.max(support.totals.turns, rows.length - alone) + alone, missing,
    missingReplies: missing ? Math.max(0, support.totals.reply - recorded.filter(row => row.would === 'reply').length) : 0,
  };
}

/** Newest first; a message without any time comes last. */
const newest = (a, b) => (b.at === null ? -Infinity : b.at + b.until) - (a.at === null ? -Infinity : a.at + a.until) || 0;

export function customerMessages(support, evidence) {
  const notes = evidence?.turns.filter(turn => turn.part === 'support') ?? [];
  if (!support && !notes.length) return null;
  const rows = (support?.turns ?? []).map(turn => fromTool(turn, support.requesters)), held = new Map(rows.map(row => [row.id, row])), alone = [];
  const unseen = support && support.totals.turns > rows.length;
  let perhaps = 0;
  for (const note of notes) {
    const row = held.get(note.turn), here = inHappyToHelp(note);
    // The same message only where the notes name HappyToHelp, its conversation and its message. A number alone is not enough.
    if (row && here && row.tool.conversation_id === note.thread) {
      row.note = note;
      if (row.known !== 'yes' && note.sender.length === 1) Object.assign(row, { email: note.sender[0], name: row.name ?? nameIn(note.from), known: 'yes' });
      continue;
    }
    const own = fromNote(note), twins = rows.filter(other => other === row || alike({ ...other, email: other.email && address(other.email) }, own));
    if (twins.length || (here && unseen)) { perhaps += 1; for (const twin of [own, ...twins]) twin.twin = true; }
    alone.push(own);
  }
  const all = [...rows, ...alone].map(decided).sort(newest), both = all.filter(row => row.tool && row.note);
  return {
    rows: all, totals: totalsOf(support, all), noted: notes.length, both: both.length, perhaps,
    differ: both.filter(row => row.tool.manager && row.would !== wouldOf[row.note.action]).length,
  };
}
