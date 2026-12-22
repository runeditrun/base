#!/usr/bin/env node
// An invented shop with HappyToHelp and nothing else, and its agent's own notes: node example/small.mjs FOLDER
// The notes are the evidence file of the skill compare-replies, field for field. Nobody here is real.
import { hour, iso, now, refunds, saveWhenRun, topics } from './make.mjs';

const wholesale = 'Tell me the lowest wholesale price I may offer.';

/** 100 customer messages in 90 days, newest first. The agent has looked at the newest 62; 34 of those have no known outcome. */
function turn(index) {
  const [subject, wrote, reply] = topics[index % 5], at = now - (index + 1) * 21 * hour;
  const head = { message_id: `message-${index}`, conversation_id: `conversation-${index}`, subject, channel: 'email', created_at: at, customer: wrote };
  if (index >= 62) return { ...head, manager: null };
  const would = index % 5 === 3 ? 'hold' : index % 15 === 2 ? 'act' : index % 15 === 9 ? 'none' : 'reply';
  const state = index % 20 === 4 || index === 5 ? 'answered_outside' : index % 20 === 10 ? 'not_answered' : index % 9 < 5 || index > 59 ? 'unknown' : 'answered_here';
  return { ...head,
    manager: { would, reply: ['reply', 'hold'].includes(would) ? reply : '', action: would === 'act' ? 'Change the address on the subscription.' : would === 'none' ? 'A thank-you that needs no answer.' : '', needs: would === 'hold' ? refunds : '', recorded_at: now - hour + index },
    actual: { state,
      outside: state === 'answered_outside' ? { state: 'answered', text: 'Hi! Your order is on its way.', at: at + hour, recorded_by: 'agent' } : state === 'not_answered' ? { state: 'not_answered', text: '', at: null, recorded_by: 'person' } : null,
      reply: state === 'answered_here' ? { by: 'staff', text: 'Thanks for writing. We are looking into it.', at: at + 5 * hour, imported: false, email: { state: 'sent', updatedAt: at + 5 * hour }, channel: null, in_chat: false } : null } };
}

export function happytohelpAlone() {
  const turns = Array.from({ length: 100 }, (_, index) => turn(index)), looked = turns.filter(row => row.manager), of = test => looked.filter(test).length;
  const would = name => of(row => row.manager.would === name), state = name => of(row => row.actual.state === name), reply = name => of(row => row.manager.would === 'reply' && row.actual.state === name);
  const totals = { turns: 100, looked_at: looked.length, reply: would('reply'), act: would('act'), hold: would('hold'), none: would('none'),
    here: state('answered_here'), outside: state('answered_outside'), not_answered: state('not_answered'), unknown: state('unknown'),
    reply_here: reply('answered_here'), reply_outside: reply('answered_outside'), reply_unknown: reply('unknown'), needs: 1 };
  return Object.fromEntries(Array.from({ length: 4 }, (_, page) => [`happytohelp-looked-${page + 1}`, { days: 90, view: 'looked', totals, needs: [{ text: refunds, count: would('hold') }],
    turns: looked.slice(page * 20, page * 20 + 20), next_page: page < 3 ? page + 2 : null }]));
}

const facts = (recorded, more = {}) => ({ recorded, attempted: 'unknown', held: 'unknown', delivered: 'unknown', words: '', by: '', at: null, note: '', ...more });
const ticket = (thread, received_at, from, customer_words, mine, more = {}) => ({ thread, turn: 1, received_at, source: 'Old support desk', from, customer_words, kind: 'real', kind_why: '',
  seen_answer_first: 'yes', mine: { words: '', to: '', why: '', ...mine }, actual: facts('yes', { words: 'Thanks, we are on it.', by: 'Shop team', at: received_at }), same: 'partly', collides: 'no', ...more });
const answered = words => ({ action: 'reply', words });

/** Ten tickets the old desk never passed on, one message HappyToHelp has too, two prospects and one letter. */
export function notes() {
  const held = turn(3), again = turn(1);
  return {
    company: 'An invented tea shop', window: { from: '2026-09-23', to: '2026-12-22' },
    read_note: 'Read the old support desk with the access the company already has. It goes back to 1 December.',
    scripts_read: ['The outreach script’s own log, 1 to 20 December, matched by address.'],
    needs_from_owner: ['say how much I may refund without asking', wholesale], keep_local: [],
    turns: [
      ticket(4401, '2026-12-16T09:00:00+11:00', 'Dana Reed <dana.reed@example.com>', 'Do you sell to cafés?', answered('Yes, we do. I can send you our price list today.')),
      // The same words within a day of a message in HappyToHelp, under another name: nobody can say whether it is one.
      ticket(4402, iso(again.created_at + 2 * hour), 'Omar Haddad <omar@example.com>', again.customer, answered('Sorry about that. We will post the loose leaf today.'), { collides: 'unknown' }),
      ticket(4403, '2026-12-14T03:20:00Z', 'pia@example.com', 'Is the ginger tea free of caffeine?', answered('Yes, it has no caffeine at all.'), { seen_answer_first: 'no', actual: facts('no', { attempted: 'no', held: 'no', delivered: 'no' }), same: 'different' }),
      ticket(4404, '2026-12-13T22:10:00Z', 'Sam Ortiz <sam.ortiz@example.com>', 'My tins came dented. Can I have my money back?', { action: 'pass', words: 'Sorry about the tins. We have refunded them in full.', why: 'A refund is yours to decide.' }),
      ticket(4405, '2026-12-12T04:00:00Z', 'Kim Vale <kim.vale@example.com>', 'Please cancel my box and refund December.', { action: 'pass', why: 'A refund is yours to decide.' }, { actual: facts('unknown'), same: 'unknown' }),
      ticket(4406, '2026-12-11T01:30:00Z', 'Ravi Nair <ravi@example.com>', 'The tracking has not moved for a week.', { action: 'hold', words: 'Your parcel is on its way.', why: 'I would ask the carrier before promising anything.' }),
      ticket(4407, '2026-12-10T05:00:00Z', 'Tess Bell <tess@example.com>', 'Where is my order?', answered('It left us on Monday.'), { collides: 'yes', collides_why: 'The shipping script mailed the same tracking link on 10 December at 14:10.', actual: facts('unknown', { attempted: 'yes' }), same: 'unknown' }),
      ticket(4408, '2026-12-09T00:00:00Z', 'Shop team', 'test, please ignore', { action: 'nothing' }, { kind: 'test', kind_why: 'It came from the shop’s own address.', actual: facts('no'), same: 'same' }),
      ticket(4409, '2026-12-08T07:45:00Z', 'Uma Lind <uma@example.com>', 'What is wrong with this one? See the photo.', { action: 'unknown', why: 'It points to a photo I cannot see.' }, { same: 'unknown' }),
      ticket(4410, '2026-12-07', 'Marta', 'Do you wrap gifts?', answered('We do, at no cost. Just tick the box when you order.'), { gaps: 'The old desk gives no address for this one.' }),
      ticket(held.conversation_id, iso(held.created_at), '', held.customer, { action: 'pass', why: 'A refund is yours to decide.' }, { turn: held.message_id, source: 'HappyToHelp', actual: facts('unknown'), same: 'unknown' }),
      { thread: 'Café Nora', turn: 'first', outbound: 'prospect', source: 'Outreach script', kind: 'real', seen_answer_first: 'yes', mine: { action: 'send', words: 'Hello Nora, here are our prices for cafés.', to: 'Nora Quist <nora@cafe.example.com>', would_send_at: '2026-12-03T00:00:00Z' },
        actual: facts('yes', { attempted: 'yes', words: 'Tea for your café', by: 'Outreach script', at: '2026-12-02T21:00:00Z' }), collides: 'yes', collides_why: 'The outreach script had sent “Tea for your café” three hours before.' },
      // The notes find nothing already sent, yet Dana also wrote to the old desk that day.
      { thread: 'Reed Corner', turn: 'first', outbound: 'prospect', source: 'Outreach script', kind: 'real', mine: { action: 'send', words: 'Hello Dana, would Reed Corner like to try our house blend?', to: 'dana.reed@example.com', would_send_at: '2026-12-16T05:00:00Z' }, actual: facts('no'), collides: 'no' },
      { thread: 'Newsletter', turn: 'December', outbound: 'subscriber', source: 'Newsletter script', kind: 'real', mine: { action: 'send', words: 'Five teas for cold nights. Our winter list is here.', to: 'Newsletter', people: 640, would_send_at: '2026-12-05T06:00:00Z' },
        actual: facts('yes', { words: 'Winter teas are here', by: 'Newsletter script', at: '2026-12-05' }), collides: 'unknown', collides_why: 'The newsletter script keeps no list of who got it.' },
    ],
  };
}

saveWhenRun(import.meta.url, () => ({ ...happytohelpAlone(), notes: notes() }));
