#!/usr/bin/env node
// Writes the answers three tools would give one invented company, a tea shop: node example/make.mjs FOLDER
// Field for field the shapes of run-happytohelp v0.4.113, run-mango v0.5.43 and run-orbit v0.4.60. Nobody here is real.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const hour = 3_600_000, now = Date.parse('2026-12-22T01:00:00Z');
export const iso = at => new Date(at).toISOString();
const day = 24 * hour, on = text => Date.parse(`${text}Z`);
export const refunds = 'Say how much I may refund without asking.';
const firsts = ['Ana', 'Ben', 'Chloe', 'Dev', 'Elif', 'Femi', 'Grace', 'Hugo', 'Ines', 'Jun', 'Kofi', 'Lena'];
const lasts = ['Abbott', 'Baptiste', 'Castro', 'Dunne', 'Eriksen', 'Farah', 'Gupta', 'Holm', 'Ito', 'Jansen'];
const customer = index => ({ id: `contact-${index % 120}`, name: `${firsts[index % 12]} ${lasts[Math.floor((index % 120) / 12)]}`, email: `${firsts[index % 12]}.${lasts[Math.floor((index % 120) / 12)]}@example.com`.toLowerCase() });
export const topics = [
  ['Where is my order?', 'I ordered two tins of Assam last week and nothing has come.', 'Your parcel left us on Monday and should reach you within two working days.'],
  ['Wrong tea', 'I asked for loose leaf and got bags. Can you swap it?', 'Sorry about that. We will post the loose leaf today, and you can keep the bags.'],
  ['Change of address', 'Please send my next box to my new flat.', 'Your next box will go to the new address.'],
  ['Refund please', 'The pot arrived cracked. I would like my money back.', 'Sorry the pot was cracked. We have refunded it in full.'],
  ['Is the green tea organic?', 'I cannot find it on the label.', 'Yes, all three of our green teas are certified organic.'],
];
const awkward = '<script>document.title="changed"</script><img src="https://tracker.example.com/x.gif" onerror="alert(1)">\n<b>Where is my order?</b> </div></details> & "thanks"';

/** 300 customer messages, one about every 66 minutes, newest first. */
function turn(index) {
  const [subject, wrote, reply] = topics[index % 5], at = now - (index + 1) * 66 * 60_000;
  const head = { message_id: `message-${index}`, conversation_id: `conversation-${index}`, subject, channel: 'email', created_at: at, customer: index === 12 ? awkward : wrote };
  if (index % 30 === 29) return { ...head, manager: null };
  const would = index % 10 === 3 ? 'hold' : index % 10 === 7 ? 'act' : index % 30 === 14 ? 'none' : 'reply';
  const state = index % 12 === 0 ? 'answered_outside' : index % 12 === 5 || index % 24 === 7 ? 'unknown' : index % 12 === 8 ? 'not_answered' : 'answered_here';
  return { ...head,
    manager: { would, reply: would === 'reply' || would === 'hold' ? reply : '', action: would === 'act' ? 'Change the address on the subscription.' : would === 'none' ? 'A thank-you that needs no answer.' : '', needs: would === 'hold' ? refunds : '', recorded_at: now - hour + index },
    actual: { state,
      outside: state === 'answered_outside' ? { state: 'answered', text: 'Hi! Your order is on its way.', at: at + hour, recorded_by: 'agent' } : state === 'not_answered' ? { state: 'not_answered', text: '', at: null, recorded_by: 'person' } : null,
      reply: state === 'answered_here' ? { by: 'staff', text: 'Thanks for writing. We are looking into it.', at: Math.min(at + 5 * hour, now - hour), imported: false, email: { state: 'sent', updatedAt: Math.min(at + 5 * hour, now - hour) }, channel: null, in_chat: false } : null } };
}

function happytohelp() {
  const turns = Array.from({ length: 300 }, (_, index) => turn(index)), looked = turns.filter(row => row.manager), waiting = turns.filter(row => !row.manager);
  const of = test => looked.filter(test).length, would = name => of(row => row.manager.would === name), state = name => of(row => row.actual.state === name);
  const reply = name => of(row => row.manager.would === 'reply' && row.actual.state === name);
  const totals = { turns: 300, looked_at: looked.length, reply: would('reply'), act: would('act'), hold: would('hold'), none: would('none'),
    here: state('answered_here'), outside: state('answered_outside'), not_answered: state('not_answered'), unknown: state('unknown'),
    reply_here: reply('answered_here'), reply_outside: reply('answered_outside'), reply_unknown: reply('unknown'), needs: 1 };
  const pages = (rows, view) => Array.from({ length: Math.ceil(rows.length / 20) }, (_, page) => ({ days: 14, view, totals, needs: [{ text: refunds, count: would('hold') }],
    turns: rows.slice(page * 20, page * 20 + 20), next_page: (page + 1) * 20 < rows.length ? page + 2 : null }));
  // Who wrote comes from the ticket list. Some people left no address, and three tickets are past the pages read.
  const rows = turns.slice(0, 297).map((row, index) => ({ id: row.conversation_id, subject: row.subject, requester: index % 50 === 49 ? { ...customer(index), name: null, email: null } : customer(index) }));
  return {
    ...Object.fromEntries(pages(looked, 'looked').map((page, index) => [`happytohelp-looked-${index + 1}`, page])),
    ...Object.fromEntries(pages(waiting, 'not_looked').map((page, index) => [`happytohelp-not-looked-${index + 1}`, page])),
    ...Object.fromEntries([0, 1, 2].map(page => [`happytohelp-tickets-${page + 1}`, { conversations: rows.slice(page * 100, page * 100 + 100), next_cursor: 'more' }])),
  };
}

function mango() {
  const script = { subject: 'Winter teas are here', first_sent_at: iso(on('2026-12-10T06:00')), last_sent_at: iso(on('2026-12-10T06:20')), sent: 1180, result_unknown: 3 };
  const went = { source: 'Weekly script', campaign: 'winter', refused: 12, ...script };
  const letter = (ref, subject, at, people, collision, more = {}) => ({ ref, kind: 'issue', subject, audience: 'Newsletter', would_send_from: iso(at), would_send_to: iso(at), people, counted_by: 'mango', note: '', collision: { people_at_most: people, reasons: [], own_plan: [], with: [], ...collision }, outside_known: true, near: [], ...more });
  const gap = 'The loads do not hold everything sent in the day either side of this.';
  const solstice = on('2026-12-17T07:00'), gifts = solstice + 3 * hour;
  return {
    'mango-read': {
      as_of: iso(now), from: iso(now - 14 * day),
      totals: { proposed: { messages: 4, copies: 3760, uncounted: 0 }, outside: { loaded: true, messages: 1, sent: 1180, refused: 12, unknown: 3 }, mango: { messages: 0, sent: 0, unknown: 0 } },
      proposals: [
        letter('winter', 'Five teas for cold nights', on('2026-12-10T08:00'), 1240, { state: 'possible', people_at_most: 1183, with: [{ from: 'Weekly script', campaign: 'winter', ...script }] }, { near: [went] }),
        letter('solstice', 'Our solstice blend', solstice, 1240, { state: 'overlap', reasons: [gap], own_plan: [{ ref: 'gifts', subject: 'Last day for gifts', would_send_from: iso(gifts), people: 1240 }] }),
        letter('gifts', 'Last day for gifts', gifts, 1240, { state: 'overlap', reasons: [gap], own_plan: [{ ref: 'solstice', subject: 'Our solstice blend', would_send_from: iso(solstice), people: 1240 }] }, { note: 'I would hold this one if the post is late.' }),
        letter('trial', 'Your first box', solstice + hour, 40, { state: 'unknown', people_at_most: null, reasons: ['Mango could not match people, because the manager gave no segment Mango can count.'] }, { audience: 'People in a trial', counted_by: 'you' }),
      ],
      outside: [went], mango: [],
      loads: [{ load_id: 'load-1', source: 'Weekly script', from: iso(now - 14 * day), to: iso(on('2026-12-15T00:00')), complete: true, rows_read: 1197, rows_kept: 1195, rows_repeated: 0, bad: [{ reason: 'Email address is not valid', count: 2, rows: [14, 801] }], notes: [] }],
      customer_flows_not_compared: 0, note: 'Read only.',
    },
    'mango-needs': { recorded: true, needs_from_owner: ['say how much I may refund  without asking', 'Tell me who approves the wording of each letter.'] },
  };
}

function orbit() {
  const logs = [{ id: 'log-1', name: 'Outreach script', loadedBy: 'Manager', loadedAt: iso(now - 2 * hour), coveredFrom: iso(on('2026-11-20T00:00')), coveredTo: iso(on('2026-12-19T00:00')), sends: 412, people: 390, untimed: 1,
    reading: { rows: 414, reports: [{ kind: 'refused', reason: 'no email address', rows: [7, 88] }], columns: {}, guessed: [], ignored: [], dateOrder: null, timezone: 'Australia/Sydney' } }];
  const answer = people => ({ asOf: iso(now), senderReady: false, logs, people,
    counts: { people: people.length, sends: people.flatMap(person => person.planned).length, contacted: people.filter(person => person.standing === 'contacted').length, unknown: 0, notInLog: people.filter(person => person.standing === 'not_in_log').length, blocked: people.filter(person => person.blocked).length, shown: people.flatMap(person => person.planned).length, logOnly: 370 },
    coverage: { from: logs[0].coveredFrom, to: logs[0].coveredTo },
    notes: { summary: 'First emails to cafés that asked for a price list.', needs: [refunds, 'Tell me the lowest price I may offer a café.'], by: 'Manager', at: iso(now - 2 * hour) }, page: 'https://sales.example.com/app/settings/mail/switch-on' });
  const mail = (id, step, at, subject, more = {}) => ({ kind: 'proposal', id, step, sendAt: at === null ? null : iso(at), subject, reason: 'They asked for a price list.', by: 'Manager', draftId: null, needsReview: null, afterLog: at === null || at > on('2026-12-19T00:00'), ...more });
  const sent = (id, at, more = {}) => ({ source: 'log', id, at: at === null ? null : iso(at), dayOnly: false, subject: 'Tea for your café', step: null, campaign: null, status: 'sent', log: 'Outreach script', ...more });
  const person = (email, name, company, planned, actual = [], more = {}) => ({ key: email, email, name, company, contactId: null, standing: actual.length ? 'contacted' : 'not_in_log', blocked: null, planned, actual, replies: [], ...more });
  const cafe = (index, at, actual, more) => person(`owner${index}@cafe${index}.example.com`, `Café owner ${index}`, `Café ${index}`, [mail(`plan-${index}`, 'First email', at, `Prices for Café ${index}`)], actual, more);
  const shopper = customer(150), buyer = customer(200);
  const plan = [
    cafe(1, on('2026-12-11T23:00'), [sent('sent-1', on('2026-12-11T20:00'))]),
    cafe(2, on('2026-12-12T23:00'), [sent('sent-2', on('2026-12-12T00:00'), { dayOnly: true })]),
    cafe(3, on('2026-12-14T23:00'), [sent('sent-3', on('2026-12-01T20:00'))], { replies: [iso(on('2026-12-02T03:00'))] }),
    cafe(4, on('2026-12-14T23:00'), [sent('sent-4', null)]),
    cafe(5, on('2026-12-13T23:00'), [], { blocked: 'Opted out, bounced or erased' }),
    // Wrote to support, and would have had a first sales email the same day.
    person(shopper.email, shopper.name, 'Corner Café', [mail('plan-shopper', 'First email', turn(150).created_at + 3 * hour, 'Prices for Corner Café')]),
    ...Array.from({ length: 14 }, (_, index) => cafe(index + 6, on('2026-12-13T02:00') + index * hour, [])),
    ...Array.from({ length: 4 }, (_, index) => cafe(index + 20, on('2026-12-23T23:00') + index * hour, [])),
  ];
  plan.at(-1).planned.push(mail('draft-1', 'Follow-up', null, 'Any questions?', { kind: 'draft', needsReview: 'Customer context changed' }));
  // The agent also asked Orbit about everybody who wrote to support, a hundred at a time.
  const asked = Array.from({ length: 120 }, (_, index) => customer(index)).map(who => plan.find(row => row.email === who.email)
    ?? person(who.email, who.name, null, [], who.email === buyer.email ? [sent('sent-buyer', turn(200).created_at - 2 * hour)] : []));
  return { 'orbit-plan': answer(plan), 'orbit-customers-1': answer(asked.slice(0, 100)), 'orbit-customers-2': answer(asked.slice(100)) };
}

export const example = () => ({ ...happytohelp(), ...mango(), ...orbit() });

/** Writes an example's answers when its own file is the one that was run. */
export function saveWhenRun(url, answers) {
  if (!process.argv[1] || resolve(process.argv[1]) !== fileURLToPath(url)) return;
  const folder = process.argv[2];
  if (!folder) throw Error('Give a folder to write to.');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const [name, answer] of Object.entries(answers())) writeFileSync(join(folder, `${name}.json`), JSON.stringify(answer), { mode: 0o600 });
}
saveWhenRun(import.meta.url, example);
