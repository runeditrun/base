// One entry per person, with everything they got and everything they would have got.
import { address, close, near } from './match.mjs';
import { nameIn, opening } from './support.mjs';

const instant = value => value === null ? null : Date.parse(value);
const point = at => ({ at, until: at, day: null });
const span = moment => moment ? { at: moment.at, until: moment.until, day: moment.day } : { at: null, until: null, day: null };
/** Any of the three shows that something went to this person at the time. */
export const wentOut = ({ recorded, attempted, delivered }) => [recorded, attempted, delivered].includes('yes');

function orbitEvents(person) {
  return [
    ...person.planned.map(send => ({ part: 'sales', origin: 'orbit', would: true, held: person.blocked ? `Orbit would not send: ${person.blocked}` : send.needsReview ? `Needs review first: ${send.needsReview}` : null,
      ...point(instant(send.sendAt)), title: send.subject, step: send.step, words: null })),
    ...person.actual.map(send => ({ part: 'sales', origin: 'orbit', would: false, source: send.source,
      ...point(instant(send.at)), ...(send.dayOnly && send.at !== null && { until: instant(send.at) + near, logDay: true }), title: send.subject, words: null })),
  ];
}

function supportEvents(row) {
  const { tool, note } = row, about = { part: 'support', title: row.subject ?? opening(row.customer), row, note }, events = [];
  const own = { ...about, origin: tool ? 'happytohelp' : 'notes' };
  if (['reply', 'send'].includes(row.would)) events.push({ ...own, would: true, held: null, ...span(tool?.manager ? row : note.sendAt ?? row), words: row.words, reply: row.would === 'reply' });
  if (tool?.actual?.reply) events.push({ ...own, would: false, source: 'here', ...point(tool.actual.reply.at), words: tool.actual.reply.text });
  if (tool?.actual?.outside?.state === 'answered') events.push({ ...own, would: false, source: 'outside', ...point(tool.actual.outside.at), words: tool.actual.outside.text || null });
  return events;
}

const actualEvent = (note, about) => ({ ...about, note, origin: 'notes', would: false, source: 'noted', ...span(note.actual.when), title: opening(note.actual.words), words: note.actual.words });

export function peopleOf(rows, sales, outbound) {
  const people = new Map();
  /** A message goes to one address, or else to nobody this page can match. */
  const person = (email, apart, name, known) => {
    const key = email ? address(email) : apart;
    if (!people.has(key)) people.set(key, { name: null, email, sales: null, known: email ? 'yes' : known, events: [] });
    const found = people.get(key);
    found.name ??= name;
    return found;
  };
  for (const one of sales?.people ?? []) {
    const found = person(one.email, null, one.name, 'yes');
    found.sales = one; found.events.push(...orbitEvents(one));
  }
  for (const row of rows) {
    const customer = person(row.email, row.conversation, row.name, row.known), { note } = row;
    for (const event of supportEvents(row)) {
      // Notes can name another recipient than the customer who wrote.
      const other = event.would && !row.tool?.manager && note.recipient.length === 1 && note.recipient[0] !== (row.email && address(row.email));
      (other ? person(note.recipient[0], null, nameIn(note.to), 'yes') : customer).events.push(event);
    }
    if (note && wentOut(note.actual) && !customer.events.some(event => event.row === row && !event.would)) customer.events.push(actualEvent(note, { part: 'support', row }));
  }
  for (const note of outbound) {
    const found = person(note.recipient.length === 1 ? note.recipient[0] : null, `note:${note.place}`, nameIn(note.to), 'not given');
    if (['send', 'pass', 'hold'].includes(note.action)) found.events.push({ part: note.part, origin: 'notes', note, would: true, held: note.goesOut ? null : note.action, ...span(note.sendAt), title: opening(note.words), words: note.words });
    if (wentOut(note.actual)) found.events.push(actualEvent(note, { part: note.part }));
  }
  return [...people.values()];
}

/** What else this person got, or would have got, that this message would have met. */
export function meetings(send, person) {
  const hits = [], unsure = [];
  let twin = false;
  for (const other of person.events) {
    // A note says itself, in `collides`, what its message and its own outcome make of each other.
    if (other === send || other.held || (send.note && other.note === send.note && other.source !== 'outside')) continue;
    const distance = close(send, other), samePart = other.part === send.part;
    if (samePart && other.would) { twin ||= send.part !== 'support' && other.origin !== send.origin && (distance !== 'no' || send.at === null || other.at === null); continue; }
    // The same customer message, answered somewhere else, meets the reply however long that answer took.
    if (samePart && send.part === 'support') { if (other.source === 'outside' && other.row === send.row) hits.push({ event: other, withinDay: true }); continue; }
    // Orbit's own rule: one earlier send outside Orbit makes this person already written to.
    if ((samePart && send.origin === 'orbit' && other.source !== 'orbit') || distance === 'yes') hits.push({ event: other, withinDay: distance === 'yes' });
    else if (distance === 'maybe') unsure.push(other);
  }
  return { hits, unsure, twin };
}

/** Each person belongs to one kind: what no single tool can show comes first. */
export function kindOf(sends) {
  const pairs = sends.flatMap(send => send.hits.map(hit => ({ part: send.event.part, hit })));
  if (pairs.some(({ part, hit }) => part !== hit.event.part)) return 'acrossParts';
  if (pairs.some(({ part }) => part === 'support')) return 'answeredTwice';
  if (!pairs.length) return 'noted';
  return pairs.some(({ hit }) => hit.withinDay) ? 'sameDay' : 'before';
}
