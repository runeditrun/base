// Puts the three tools beside each other: one entry per person, one state per message that would have gone out.
import { needsFromOwner } from './needs.mjs';

/** Mango's own rule for two messages to one person, used here for all three tools. */
const near = 86_400_000;
const time = value => value === null ? null : Date.parse(value);
const address = value => value.trim().toLowerCase();

/** Is everything from `from` to `to` inside the loaded logs, without a gap between them? */
function covered(logs, from, to) {
  const spans = logs.filter(log => log.coveredFrom && log.coveredTo).map(log => [time(log.coveredFrom), time(log.coveredTo)]).sort((a, b) => a[0] - b[0]);
  let reached = from;
  for (const [start, end] of spans) if (start <= reached) reached = Math.max(reached, end);
  return spans.length > 0 && reached >= to;
}

/** 'yes', 'maybe' or 'no': do two moments fall within a day of each other? A log that gives only the day cannot always say. */
function close(a, b) {
  if (a.at === null || b.at === null) return 'no';
  const gap = Math.abs(a.at - b.at);
  if (!a.dayOnly && !b.dayOnly) return gap < near ? 'yes' : 'no';
  const [day, other] = a.dayOnly ? [a, b] : [b, a];
  const furthest = Math.max(Math.abs(other.at - day.at), Math.abs(other.at - day.at - near)), inside = other.at >= day.at && other.at <= day.at + near;
  return inside || furthest < near ? 'yes' : gap < 2 * near ? 'maybe' : 'no';
}

function peopleOf(support, sales) {
  const people = new Map();
  for (const person of sales?.people ?? []) {
    const events = [
      ...person.planned.map(send => ({ tool: 'sales', would: true, held: person.blocked ? `Orbit would not send: ${person.blocked}` : send.needsReview ? `Needs review first: ${send.needsReview}` : null,
        id: `${send.kind}:${send.id}`, at: time(send.sendAt), dayOnly: false, title: send.subject, step: send.step, reason: send.reason, kind: send.kind, words: null })),
      ...person.actual.map(send => ({ tool: 'sales', would: false, source: send.source, at: time(send.at), dayOnly: send.dayOnly, title: send.subject, words: null })),
    ];
    people.set(address(person.email), { name: person.name, email: person.email, sales: person, known: 'yes', events });
  }
  for (const turn of support?.turns ?? []) {
    const listed = support.requesters.has(turn.conversation_id), who = support.requesters.get(turn.conversation_id);
    const key = who?.email ? address(who.email) : `conversation:${turn.conversation_id}`;
    if (!people.has(key)) people.set(key, { name: who?.name ?? null, email: who?.email ?? null, sales: null, known: who?.email ? 'yes' : listed ? 'no address' : 'not given', events: [] });
    const person = people.get(key), { manager, actual } = turn, about = { tool: 'support', message: turn.message_id, title: turn.subject, dayOnly: false };
    person.name ??= who?.name ?? null;
    if (manager?.would === 'reply') person.events.push({ ...about, would: true, held: null, id: turn.message_id, at: turn.created_at, words: manager.reply, turn });
    if (actual?.reply) person.events.push({ ...about, would: false, source: 'here', at: actual.reply.at, words: actual.reply.text });
    if (actual?.outside?.state === 'answered') person.events.push({ ...about, would: false, source: 'outside', at: actual.outside.at, words: actual.outside.text || null });
  }
  return [...people.values()];
}

/** What else this person got, or would have got, that this message would have met. */
function meetings(send, person) {
  const hits = [], unsure = [];
  for (const other of person.events) {
    if (other === send || other.held) continue;
    const distance = close(send, other), sameTool = other.tool === send.tool;
    if (sameTool && other.would) continue;
    // The same customer message, answered somewhere else, meets the reply however long that answer took.
    if (sameTool && send.tool === 'support') { if (other.source === 'outside' && other.message === send.message) hits.push({ ...other, withinDay: true }); continue; }
    // Orbit's own rule: one earlier send outside Orbit makes this person already written to.
    if (sameTool && other.source !== 'orbit' || distance === 'yes') hits.push({ ...other, withinDay: distance === 'yes' });
    else if (distance === 'maybe') unsure.push(other);
  }
  return { hits, unsure };
}

/** Each person belongs to one kind: what no single tool can show comes first. */
function kindOf(sends) {
  const pairs = sends.flatMap(send => send.hits.map(hit => ({ send: send.event, hit })));
  if (pairs.some(({ send, hit }) => send.tool !== hit.tool)) return 'acrossTools';
  if (pairs.some(({ send }) => send.tool === 'support')) return 'answeredTwice';
  return pairs.some(({ hit }) => hit.withinDay) ? 'sameDay' : 'before';
}

const reasons = {
  answer: 'Nobody has recorded whether these customer messages were answered somewhere else.',
  who: 'HappyToHelp was not asked who wrote, so nobody can match these with Orbit.',
  address: 'The customer left no address, so nobody can match them with Orbit.',
  asked: 'Orbit was not asked about these customers.',
  noLog: 'No log of what your scripts sent is loaded in Orbit.',
  gap: 'The log in Orbit does not cover the day before and after.',
  untimed: 'Orbit has an email to the same person without a time.',
  dayOnly: 'The log gives only the day, not the time.',
  letter: 'A letter went out, or would have, within a day. Mango does not say to whom.',
  paged: 'These recorded replies were not in the pages this was made from.',
};

/** The first thing that stops anyone from saying that nothing else reached this person. */
function gapFor(send, person, { support, letters, sales }) {
  const letterNear = letters && send.at !== null && [
    ...letters.proposals.filter(row => row.people !== 0).map(row => [row.would_send_from, row.would_send_to]),
    ...[...letters.outside, ...letters.mango].filter(row => row.sent + row.result_unknown > 0).map(row => [row.first_sent_at, row.last_sent_at ?? row.first_sent_at]),
  ].some(([from, to]) => send.at > time(from) - near && send.at < time(to) + near);
  if (send.tool === 'support' && send.turn.actual.state === 'unknown') return reasons.answer;
  if (sales) {
    if (person.known !== 'yes') return person.known === 'not given' ? reasons.who : reasons.address;
    if (!person.sales) return reasons.asked;
    if (!sales.logs.length) return reasons.noLog;
    const now = time(sales.asOf), at = Math.min(send.at ?? now, now);
    if (!covered(sales.logs, at - near, Math.min(at + near, now))) return reasons.gap;
    if (send.tool === 'support' && person.events.some(event => event.tool === 'sales' && !event.held && event.at === null)) return reasons.untimed;
  }
  if (support && send.tool === 'sales' && send.at !== null
    && support.turns.some(turn => !support.requesters.has(turn.conversation_id) && Math.abs(turn.created_at - send.at) < near)) return reasons.who;
  return letterNear ? reasons.letter : null;
}

function supportTotals({ totals, turns }) {
  const looked = turns.filter(turn => turn.manager), missing = Math.max(0, totals.looked_at - looked.length);
  if (missing) return { ...totals, missing, missingReplies: Math.max(0, totals.reply - looked.filter(turn => turn.manager.would === 'reply').length) };
  const of = test => looked.filter(test).length;
  return { ...totals, reply_outside: of(turn => turn.manager.would === 'reply' && turn.actual.outside?.state === 'answered'), looked_at: looked.length, turns: Math.max(totals.turns, looked.length), missing: 0, missingReplies: 0,
    ...Object.fromEntries(['reply', 'act', 'hold', 'none'].map(would => [would, of(turn => turn.manager.would === would)])),
    ...Object.fromEntries([['here', 'answered_here'], ['outside', 'answered_outside'], ['not_answered', 'not_answered'], ['unknown', 'unknown']].map(([name, state]) => [name, of(turn => turn.actual.state === state)])) };
}

export function join(answers) {
  const { support, letters, sales } = answers, people = peopleOf(support, sales);
  const sends = [], held = [];
  for (const person of people) for (const event of person.events) {
    if (!event.would) continue;
    if (event.held) { held.push({ person, event }); continue; }
    const { hits, unsure } = meetings(event, person), reason = hits.length ? null : unsure.length ? reasons.dayOnly : gapFor(event, person, answers);
    sends.push({ person, event, hits, reason, state: hits.length ? 'met' : reason ? 'unknown' : 'none' });
  }
  const totals = support && supportTotals(support);
  const why = new Map();
  for (const { reason } of sends) if (reason) why.set(reason, (why.get(reason) ?? 0) + 1);
  if (totals?.missingReplies) why.set(reasons.paged, totals.missingReplies);

  // A person met twice is one person, whichever tools the messages came from.
  const met = people.map(person => ({ person, sends: sends.filter(send => send.person === person && send.state === 'met') })).filter(row => row.sends.length)
    .map(row => ({ ...row, kind: kindOf(row.sends), withinDay: row.sends.some(send => send.hits.some(hit => hit.withinDay)), at: Math.max(...row.sends.map(send => send.event.at ?? 0)) }))
    .sort((a, b) => b.at - a.at);
  const letterRows = letters?.proposals.map(row => {
    const from = time(row.would_send_from) - near, to = time(row.would_send_to) + near;
    const others = new Set(sends.filter(({ event }) => event.at !== null && event.at > from && event.at < to).map(send => send.person)).size;
    return { ...row, others };
  }) ?? [];
  const planned = sales?.people.filter(person => person.planned.length) ?? [];
  const plannedSends = planned.reduce((sum, person) => sum + person.planned.length, 0);
  return {
    ...answers, totals, sends, met, letterRows, held: [...held, ...(support?.turns ?? []).filter(turn => turn.manager?.would === 'hold').map(turn => ({ turn }))],
    why: [...why].map(([reason, amount]) => ({ reason, amount })).sort((a, b) => b.amount - a.amount),
    unknown: [...why.values()].reduce((sum, amount) => sum + amount, 0),
    anonymous: met.filter(row => row.person.known !== 'yes').length,
    plan: sales && { people: planned, sends: Math.max(sales.sends, plannedSends), unread: Math.max(0, sales.sends - plannedSends),
      contacted: planned.filter(person => person.standing === 'contacted').length, notInLog: planned.filter(person => person.standing === 'not_in_log').length,
      unknown: planned.filter(person => person.standing === 'unknown').length, replied: planned.filter(person => person.replies.length).length },
    needs: needsFromOwner(answers, totals),
  };
}
