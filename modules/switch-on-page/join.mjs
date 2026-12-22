// Puts the tools and the agent's own notes beside each other: one entry per person, one state per message.
import { gapFor, reasons } from './gaps.mjs';
import { close, near } from './match.mjs';
import { needsFromOwner } from './needs.mjs';
import { kindOf, meetings, peopleOf, wentOut } from './people.mjs';
import { customerMessages } from './support.mjs';

const time = value => Date.parse(value);
const nowhere = { at: null, until: null };

/** Everything that went to a list, or would have. Nobody can say who was on it. */
function letterTimes(letters, lists) {
  const given = (would, from, to) => ({ would, at: time(from), until: time(to ?? from) });
  return [
    ...(letters?.proposals ?? []).filter(row => row.people !== 0).map(row => given(true, row.would_send_from, row.would_send_to)),
    ...[...(letters?.outside ?? []), ...(letters?.mango ?? [])].filter(row => row.sent + row.result_unknown > 0).map(row => given(false, row.first_sent_at, row.last_sent_at)),
    ...lists.flatMap(note => [note.goesOut && { would: true, ...(note.sendAt ?? nowhere) }, wentOut(note.actual) && { would: false, ...(note.actual.when ?? note.sendAt ?? nowhere) }]).filter(Boolean),
  ];
}

function sendsOf(people, support, answers, letters) {
  const events = people.flatMap(person => person.events.filter(event => !event.held).map(event => ({ part: event.part, at: event.at, until: event.until, person, unnamed: person.known === 'not given' })));
  // A message nobody has looked at yet has no event, and may still come from somebody written to.
  const unread = (support?.rows ?? []).filter(row => row.known === 'not given').map(row => ({ part: 'support', at: row.at, until: row.until, unnamed: true }));
  const around = { sales: answers.sales, letters, strangers: [...events, ...unread] };
  return people.flatMap(person => person.events.filter(event => event.would && !event.held).map(event => {
    const { hits, unsure, twin } = meetings(event, person), met = hits.length > 0 || event.note?.collides === 'yes';
    const reason = met ? null : twin ? reasons.twin : unsure.length ? reasons.dayOnly : gapFor(event, person, around);
    return { person, event, hits, reason, state: met ? 'met' : reason ? 'unknown' : 'none' };
  }));
}

function planOf(sales) {
  const people = sales.people.filter(person => person.planned.length), sends = people.reduce((sum, person) => sum + person.planned.length, 0);
  const of = standing => people.filter(person => person.standing === standing).length;
  return { people, sends: Math.max(sales.sends, sends), unread: Math.max(0, sales.sends - sends), contacted: of('contacted'), notInLog: of('not_in_log'), unknown: of('unknown'), replied: people.filter(person => person.replies.length).length };
}

/** Mango's letters and the agent's own to a list, in the order they would have gone out. */
function letterRows(letters, lists, sends) {
  const rows = [
    ...(letters?.proposals ?? []).map(row => ({ mango: row, at: time(row.would_send_from), until: time(row.would_send_to), state: row.collision.state })),
    ...lists.filter(note => note.goesOut).map(note => ({ note, ...(note.sendAt ?? nowhere), state: { yes: 'met', no: 'clear', unknown: 'unknown' }[note.collides] })),
  ];
  return rows.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || 0).map(row => ({
    ...row, others: row.at === null ? 0 : new Set(sends.filter(({ event }) => event.at !== null && event.until > row.at - near && event.at < row.until + near).map(send => send.person)).size,
  }));
}

/** What this page says about each part of the company, and where that came from. */
function partsOf(answers, turns) {
  const tools = { support: 'happytohelp', letters: 'mango', sales: 'orbit' };
  return Object.fromEntries(['support', 'letters', 'sales', 'customers'].map(part => {
    const notes = turns.filter(turn => turn.part === part);
    return [part, { notes, from: [answers[part] && tools[part], notes.length && 'notes'].filter(Boolean) }];
  }));
}

export function join(answers) {
  const { letters, sales, evidence } = answers, turns = evidence?.turns ?? [], support = customerMessages(answers.support, evidence);
  // A message about a customer's own can go to a list too. It is a support message there and a letter here.
  const lists = turns.filter(turn => turn.list), outbound = turns.filter(turn => turn.outbound && !turn.list);
  const people = peopleOf((support?.rows ?? []).map(row => row.note?.list && !row.tool?.manager ? { ...row, would: null } : row), sales, outbound);
  const sends = sendsOf(people, support, answers, letterTimes(letters, lists)), missingReplies = support?.totals.missingReplies ?? 0;
  const why = new Map();
  for (const { reason } of sends) if (reason) why.set(reason, (why.get(reason) ?? 0) + 1);
  if (missingReplies) why.set(reasons.paged, missingReplies);

  // A person met twice is one person, wherever the messages came from.
  const met = people.map(person => ({ person, sends: sends.filter(send => send.person === person && send.state === 'met') })).filter(row => row.sends.length)
    .map(row => ({ ...row, kind: kindOf(row.sends), at: Math.max(...row.sends.map(send => send.event.at ?? 0)) }))
    .sort((a, b) => b.at - a.at);
  const held = [
    ...(support?.rows ?? []).filter(row => ['hold', 'kept'].includes(row.would)).map(row => ({ waits: row.would === 'hold', row })),
    ...turns.filter(turn => turn.outbound && ['pass', 'hold'].includes(turn.action)).map(note => ({ waits: note.action === 'pass', note })),
    ...people.flatMap(person => person.events.filter(event => event.held && event.origin === 'orbit').map(event => ({ person, event }))),
  ];
  const plan = sales && planOf(sales), prospects = outbound.filter(note => note.part === 'sales');
  const joined = {
    tools: { support: answers.support, letters, sales }, evidence, support, plan, sends, met, held, lists,
    parts: partsOf(answers, turns), letterRows: letterRows(letters, lists, sends),
    checked: sends.length + missingReplies, unknown: [...why.values()].reduce((sum, amount) => sum + amount, 0),
    why: [...why].map(([reason, amount]) => ({ reason, amount })).sort((a, b) => b.amount - a.amount),
    anonymous: met.length > 1 ? met.filter(row => row.person.known !== 'yes').length : 0,
    // Two plans for one prospect, or two letters of one day, may be one message that is in both places.
    perhaps: {
      sales: prospects.filter(note => people.some(person => person.events.some(event => event.note === note && event.would) && person.events.some(event => event.origin === 'orbit' && event.would))).length,
      letters: lists.filter(note => note.part === 'letters' && note.sendAt && letters?.proposals.some(row => close(note.sendAt, { at: time(row.would_send_from), until: time(row.would_send_to) }) !== 'no')).length,
    },
  };
  return { ...joined, needs: needsFromOwner(joined) };
}
