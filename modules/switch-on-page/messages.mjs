// The words behind the numbers: people reached twice, what would have been held, and every message.
import { count, html, number, said, words } from './html.mjs';

export const toolNames = { support: 'HappyToHelp', letters: 'Mango', sales: 'Orbit' };
const sources = { here: 'Reply saved in HappyToHelp', outside: 'Answered outside HappyToHelp', log: 'Sent by your scripts', mailbox: 'Sent from a connected mailbox', by_hand: 'Sent by hand', orbit: 'Sent by Orbit' };
const planned = { proposal: 'Your agent’s plan', draft: 'A saved draft', scheduled: 'Already scheduled in Orbit' };
const would = { reply: 'Would have replied', act: 'Would have done something without replying', hold: 'Would have waited for you', none: 'Would have left it alone' };
const authors = { assistant: 'The AI assistant', sponsored: 'Your agent', staff: 'Your team', imported_staff: 'Your team, in your old service' };

export const fold = (title, body, amount) => html`<details><summary><span>${title}</span>${amount === undefined ? null : html` <span class="amount">${number(amount)}</span>`}</summary><div class="fold">${body}</div></details>`;
/** The first few in sight, the rest one click away. */
export const firstFew = (rows, show, more) => [rows.slice(0, show), rows.length > show && fold(more, rows.slice(show), rows.length - show)];

const moment = (event, clock) => event.at === null ? 'No time given' : event.dayOnly ? `${clock.date(event.at)}, time not in the log` : clock.moment(event.at);
const nameOf = person => person.name ?? person.email ?? null;
const who = person => nameOf(person) ? said(nameOf(person)) : 'A customer HappyToHelp does not name';

function eventLine(event, clock) {
  const title = event.title ? html`“${said(event.title)}”` : 'No subject';
  return html`<li class="${event.would ? 'would' : 'did'}">
    <p><b>${event.would ? event.tool === 'support' ? 'Would have replied' : 'Would have been sent' : sources[event.source]}</b> <span class="quiet">${moment(event, clock)}</span></p>
    <p>${event.would && event.tool === 'sales' ? html`${said(event.step)}, by Orbit: ` : null}${title}</p>
    ${event.words ? fold('Read the words', words(event.words)) : null}</li>`;
}

export const metKinds = {
  acrossTools: 'Support and prospect mail to the same person within a day',
  answeredTwice: 'A second answer to a question already answered somewhere else',
  sameDay: 'Prospect mail within a day of one already sent',
  before: 'Prospect mail to somebody already written to at another time',
};
export function metPerson({ person, sends }, clock) {
  const shown = new Set(sends.flatMap(send => [send.event, ...person.events.filter(event => send.hits.some(hit => hit.at === event.at && hit.source === event.source && hit.title === event.title && hit.would === event.would && hit.tool === event.tool))]));
  return fold(html`${who(person)} <span class="quiet">${count(sends.length, 'message')} would have come on top</span>`, html`${person.name && person.email ? html`<p class="quiet">${said(person.email)}${person.sales?.company ? html`, ${said(person.sales.company)}` : null}</p>` : null}
    <ol class="events">${[...shown].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity)).map(event => eventLine(event, clock))}</ol>`);
}

const letterMarks = {
  overlap: ['warn', 'Another planned letter reaches the same people'], possible: ['warn', 'May have reached people who had already been written to'],
  unknown: ['unsure', 'Not known'], clear: ['fine', 'Mango found nobody written to twice'],
};
export function letterCard(row, clock) {
  const { collision } = row, [tone, label] = letterMarks[collision.state], day = at => clock.moment(Date.parse(at));
  return html`<article class="card"><h3>${said(row.subject)}</h3>
    <p class="quiet">${row.kind === 'welcome' ? 'Welcome mail, ' : null}${day(row.would_send_from)}${row.would_send_to === row.would_send_from ? null : ` to ${day(row.would_send_to)}`}. To ${said(row.audience)}: ${row.people === null ? 'people not counted' : count(row.people, 'person', 'people')}${row.people !== null && row.counted_by === 'you' ? ' (your agent’s own number)' : null}.</p>
    <p class="mark ${tone}">${label}</p>
    ${collision.own_plan.map(plan => html`<p>${count(plan.people, 'person', 'people')} would also have got “${said(plan.subject)}” on ${day(plan.would_send_from)}.</p>`)}
    ${collision.with.map(mail => html`<p>“${said(mail.subject ?? 'No subject')}” went out from ${mail.from === 'mango' ? 'Mango' : said(mail.from)} on ${day(mail.first_sent_at)}: ${number(mail.sent)} sent${mail.result_unknown ? `, ${number(mail.result_unknown)} not known` : null}.</p>`)}
    ${collision.with.length && collision.people_at_most !== null ? html`<p>At most ${count(collision.people_at_most, 'person', 'people')} got both, and it can be none. Mango’s own page, Switch on, has the exact number.</p>` : null}
    ${collision.reasons.length ? html`<p>Not known: ${said(collision.reasons.join(' '))}</p>` : null}
    ${row.others ? html`<p>Within a day, the other tools would have written to ${count(row.others, 'person', 'people')}. Mango does not say whether they also get this letter.</p>` : null}
    ${row.note ? html`<p>Your agent’s note: ${said(row.note)}</p>` : null}</article>`;
}

function mailState(reply) {
  const state = reply.email?.state;
  if (state === 'sent') return 'HappyToHelp handed it to the mail service.';
  return state ? 'HappyToHelp has no record that it was emailed.' : null;
}

function happened({ reply, outside, state }, clock) {
  return [
    reply && html`<p><b>${authors[reply.by] ?? 'Somebody'} replied in HappyToHelp</b> <span class="quiet">${clock.moment(reply.at)}</span></p>${reply.text === null ? html`<p>That reply was deleted.</p>` : words(reply.text)}${mailState(reply) && html`<p class="quiet">${mailState(reply)}</p>`}`,
    outside?.state === 'answered' && html`<p><b>Answered somewhere else</b> <span class="quiet">${outside.at === null ? 'No time given' : clock.moment(outside.at)}</span></p>${outside.text ? words(outside.text) : html`<p class="quiet">The words were not recorded.</p>`}`,
    state === 'not_answered' && html`<p><b>Nobody answered</b></p>`,
    state === 'unknown' && html`<p><b>Not known.</b> There is no reply in HappyToHelp and nobody has said what happened.</p>`,
  ];
}

const shortState = { answered_here: 'answered in HappyToHelp', answered_outside: 'answered somewhere else', not_answered: 'nobody answered', unknown: 'not known' };
function turnLine(turn, clock) {
  const { manager, actual } = turn;
  return fold(html`${said(turn.subject || 'No subject')} <span class="quiet">${clock.moment(turn.created_at)}${manager ? `, ${shortState[actual.state]}` : null}</span>`, html`<div class="sides">
    <section><h4>The customer wrote</h4>${turn.customer ? words(turn.customer) : html`<p class="quiet">No words were returned.</p>`}</section>
    <section><h4>Your agent</h4>${manager ? html`<p><b>${would[manager.would]}</b></p>${manager.action && html`<p>${said(manager.action)}</p>`}${manager.reply && html`${manager.would === 'reply' ? null : html`<p class="quiet">Its reply, if you agree:</p>`}${words(manager.reply)}`}${manager.needs && html`<p>Needs from you: ${said(manager.needs)}</p>`}` : html`<p>Not looked at yet.</p>`}</section>
    ${manager && html`<section><h4>What really happened</h4>${happened(actual, clock)}</section>`}</div>`);
}

export function heldSection({ held, letters }, clock) {
  const waiting = held.filter(item => item.turn), stopped = held.filter(item => item.event);
  return html`<section><h2>What would have been held back</h2>
    ${held.length ? html`<p>${count(held.length, 'message')} would not have gone out without somebody deciding.</p>` : html`<p>Nothing is recorded as held back.</p>`}
    ${waiting.length ? html`<h3>Customer messages waiting for you: ${number(waiting.length)}</h3>${firstFew(waiting.map(({ turn }) => turnLine(turn, clock)), 5, 'Show the rest')}` : null}
    ${stopped.length ? html`<h3>Mail to prospects Orbit would not send yet: ${number(stopped.length)}</h3><ul>${stopped.map(({ person, event }) => html`<li>${who(person)}: “${said(event.title)}”. ${said(event.held)}.</li>`)}</ul>` : null}
    ${letters ? html`<p>Mango does not record a letter as held back. A note on the letter may say so.</p>` : null}</section>`;
}

function plannedPerson(person, clock) {
  const standing = { contacted: 'already written to', unknown: 'not known, no log loaded', not_in_log: 'not in the loaded log' }[person.standing];
  return fold(html`${said(person.name ?? person.email)} <span class="quiet">${standing}</span>`, html`<p class="quiet">${said(person.email)}</p><div class="sides">
    <section><h4>Would have been sent</h4><ul>${person.planned.map(send => html`<li><b>${said(send.step)}</b> ${send.sendAt ? clock.moment(Date.parse(send.sendAt)) : 'No time given'}<br>“${said(send.subject)}”. ${planned[send.kind]}.${send.reason && html`<br>Why: ${said(send.reason)}`}${person.blocked && html`<br>Orbit would not send: ${said(person.blocked)}.`}${send.needsReview && html`<br>Needs review first: ${said(send.needsReview)}.`}</li>`)}</ul></section>
    <section><h4>What really happened</h4>${person.actual.length ? html`<ul>${person.actual.map(send => html`<li><b>${sources[send.source]}</b> ${moment({ at: send.at === null ? null : Date.parse(send.at), dayOnly: send.dayOnly }, clock)}<br>${send.subject ? html`“${said(send.subject)}”` : 'Subject not in the log'}</li>`)}</ul>` : html`<p>${person.standing === 'unknown' ? 'Not known until a log is loaded.' : 'Nothing in the loaded log.'}</p>`}
    ${person.replies.length ? html`<p>They wrote back on ${person.replies.map(at => clock.date(Date.parse(at))).join(', ')}.</p>` : null}</section></div>`);
}

export function everyMessage({ support, letters, plan, letterRows, sales }, clock) {
  const groups = support ? [...Object.keys(would).map(key => [would[key], support.turns.filter(turn => turn.manager?.would === key)]), ['Not looked at yet', support.turns.filter(turn => !turn.manager)]].filter(([, turns]) => turns.length) : [];
  return html`<section><h2>Every message</h2>
    ${groups.length ? html`<h3>Support replies</h3>${groups.map(([title, turns]) => fold(title, turns.map(turn => turnLine(turn, clock)), turns.length))}` : null}
    ${letters ? html`<h3>Letters to subscribers</h3><p>The words of a letter are on Mango’s own page, Switch on.</p>${letterRows.length ? fold('Letters that would have gone out', letterRows.map(row => letterCard(row, clock)), letterRows.length) : null}${letters.outside.length ? fold('Letters your scripts sent', html`<ul>${letters.outside.map(row => html`<li>“${said(row.subject ?? 'No subject')}” from ${said(row.source)}, ${clock.moment(Date.parse(row.first_sent_at))}: ${number(row.sent)} sent, ${number(row.refused)} refused, ${number(row.result_unknown)} not known</li>`)}</ul>`, letters.outside.length) : null}` : null}
    ${plan ? html`<h3>Mail to prospects</h3><p>The words are on Orbit’s own page${orbitLink(sales.page)}.</p>${plan.people.length ? fold('Person by person', plan.people.map(person => plannedPerson(person, clock)), plan.people.length) : null}` : null}</section>`;
}
function orbitLink(page) {
  return URL.canParse(page) && new URL(page).protocol === 'https:' ? html`: <a href="${page}" rel="noreferrer">Before you switch on</a>` : null;
}
