// The words behind the numbers: people reached twice, what would have been held, and every message.
import { count, firstFew, fold, html, number, said, words } from './html.mjs';
import { letterCard, letterIsTwice } from './letters.mjs';
import { isTest, noteHappened, noteJudgment, noteLine } from './noted.mjs';
import { opening } from './support.mjs';

const sources = { here: 'Reply saved in HappyToHelp', outside: 'Answered outside HappyToHelp', log: 'Sent by your scripts', mailbox: 'Sent from a connected mailbox', by_hand: 'Sent by hand', orbit: 'Sent by Orbit', noted: 'Sent at the time, by your agent’s notes' };
const planned = { proposal: 'Your agent’s plan', draft: 'A saved draft', scheduled: 'Already scheduled in Orbit' };
const would = {
  reply: 'Would have replied', send: 'Would have sent another message', act: 'Would have done something without replying', hold: 'Would have waited for you',
  kept: 'Would have kept it unsent', none: 'Would have left it alone', unjudged: 'Your agent could not judge these',
};
const authors = { assistant: 'The AI assistant', sponsored: 'Your agent', staff: 'Your team', imported_staff: 'Your team, in your old service' };

/** A person by name or address, or else by what they wrote. */
const who = ({ person, sends: [send] }, clock) => person.name ?? person.email ? said(person.name ?? person.email) : html`Somebody without a known address: ${send.event.title ? html`“${said(send.event.title)}”, ` : null}${clock.when(send.event)}`;

function eventLine(event, clock) {
  return html`<li class="${event.would ? 'would' : 'did'}">
    <p><b>${event.would ? event.reply ? 'Would have replied' : 'Would have been sent' : sources[event.source]}</b> <span class="quiet">${clock.when(event)}</span></p>
    <p>${event.step ? html`${said(event.step)}, by Orbit: ` : null}${event.title ? html`“${said(event.title)}”` : event.words ? null : 'No subject'}</p>
    ${event.words ? fold('Read the words', words(event.words)) : null}</li>`;
}

/** Why somebody would have heard twice: a heading, and a few words for the first screen. */
export const metKinds = {
  acrossParts: ['Support and other mail to the same person within a day', 'would have had support and other mail within a day'],
  answeredTwice: ['A second answer to a question already answered somewhere else', 'would have had a second answer to the same question'],
  sameDay: ['Mail within a day of one already sent', 'had been written to within a day'],
  before: ['Prospect mail to somebody already written to at another time', 'had been written to at another time'],
  noted: ['Your agent found something already sent that it would have repeated or crossed', 'had already been sent something close, as your agent judged it'],
};
function metPerson(row, clock) {
  const { person, sends } = row, shown = new Set(sends.flatMap(send => [send.event, ...send.hits.map(hit => hit.event)]));
  const judged = sends.map(send => send.event.note).filter(note => note?.collides === 'yes');
  return fold(html`${who(row, clock)} <span class="quiet">${count(sends.length, 'message')} would have come on top${sends.some(send => isTest(send.event.note)) ? ', a test' : null}</span>`, html`${person.name && person.email ? html`<p class="quiet">${said(person.email)}${person.sales?.company ? html`, ${said(person.sales.company)}` : null}</p>` : null}
    ${judged.map(note => html`<p>Your agent found: ${note.collidesWhy ? said(note.collidesWhy) : 'something already sent. It does not say what.'}</p>`)}
    <ol class="events">${[...shown].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || 0).map(event => eventLine(event, clock))}</ol>`);
}

export function twiceSection({ met, letterRows, anonymous }, clock) {
  const letters = letterRows.filter(row => letterIsTwice(row) || row.state === 'unknown' || row.others);
  return html`<section><h2>Who would have heard from you more than once</h2>
    ${met.length ? html`<p>Each person is here once, wherever the messages came from.${anonymous ? ` ${number(anonymous)} of these are messages without a known address, so one person with two of them would be here twice.` : null}</p>${Object.entries(metKinds).map(([kind, [title]]) => [title, met.filter(row => row.kind === kind)]).filter(([, rows]) => rows.length)
      .map(([title, rows]) => html`<h3>${title}: ${count(rows.length, 'person', 'people')}</h3>${firstFew(rows.map(row => metPerson(row, clock)), 3, 'Show the rest')}`)}` : html`<p>Nobody was found among the messages to one person.</p>`}
    ${letters.length ? html`<h3>Letters to look at</h3><p>Nobody can say here who a letter to a list reaches, so letters are never added to the people above.</p>${firstFew(letters.map(row => letterCard(row, clock)), 3, 'Show the rest')}` : null}</section>`;
}

function mailState(reply) {
  const state = reply.email?.state;
  if (state === 'sent') return 'HappyToHelp handed it to the mail service.';
  return state ? 'HappyToHelp has no record that it was emailed.' : null;
}

function toolHappened({ reply, outside, state }, clock) {
  return [
    reply && html`<p><b>${authors[reply.by] ?? 'Somebody'} replied in HappyToHelp</b> <span class="quiet">${clock.moment(reply.at)}</span></p>${reply.text === null ? html`<p>That reply was deleted.</p>` : words(reply.text)}${mailState(reply) && html`<p class="quiet">${mailState(reply)}</p>`}`,
    outside?.state === 'answered' && html`<p><b>Answered somewhere else</b> <span class="quiet">${outside.at === null ? 'No time given' : clock.moment(outside.at)}</span></p>${outside.text ? words(outside.text) : html`<p class="quiet">The words were not recorded.</p>`}`,
    state === 'not_answered' && html`<p><b>Nobody answered</b></p>`,
    state === 'unknown' && html`<p><b>Not known.</b> There is no reply in HappyToHelp and nobody has said what happened.</p>`,
  ];
}

const shortState = { answered_here: 'answered in HappyToHelp', answered_outside: 'answered somewhere else', not_answered: 'nobody answered', unknown: 'not known whether answered' };
function messageLine(row, clock) {
  const { tool, note } = row, manager = tool?.manager, differs = manager && note;
  return fold(html`${said(row.subject ?? opening(row.customer) ?? 'No subject')} <span class="quiet">${row.name && html`${said(row.name)}, `}${clock.when(row)}${row.would ? `, ${shortState[row.state]}` : null}${isTest(note) ? ', a test' : null}</span>`, html`<div class="sides">
    <section><h4>The customer wrote</h4>${row.customer ? words(row.customer) : html`<p class="quiet">No words were returned.</p>`}</section>
    <section><h4>Your agent</h4>${row.would ? html`<p><b>${row.would === 'unjudged' ? 'Could not judge this one' : would[row.would]}</b></p>${row.action && html`<p>${said(row.action)}</p>`}${row.words && html`${['reply', 'send'].includes(row.would) ? null : html`<p class="quiet">Its reply, if you agree:</p>`}${words(row.words)}`}${row.needs && html`<p>Needs from you: ${said(row.needs)}</p>`}` : html`<p>Not looked at yet.</p>`}</section>
    ${row.would && html`<section><h4>What really happened</h4>${manager ? toolHappened(tool.actual, clock) : noteHappened(note, clock)}</section>`}</div>
    ${differs ? html`<p>This message is also in your agent’s own notes. It counts once, as HappyToHelp has it.</p>${noteHappened(note, clock)}` : null}${note && noteJudgment(note)}`);
}

export function heldSection({ held, tools }, clock) {
  const line = item => item.row ? messageLine(item.row, clock) : noteLine(item.note, clock);
  const waiting = held.filter(item => item.waits), kept = held.filter(item => item.waits === false), stopped = held.filter(item => item.event);
  return html`<section><h2>What would have been held back</h2>
    ${held.length ? html`<p>${count(held.length, 'message')} would not have gone out without somebody deciding.</p>` : html`<p>Nothing is recorded as held back.</p>`}
    ${waiting.length ? html`<h3>Waiting for you: ${number(waiting.length)}</h3>${firstFew(waiting.map(line), 5, 'Show the rest')}` : null}
    ${kept.length ? html`<h3>Kept unsent for another reason: ${number(kept.length)}</h3>${firstFew(kept.map(line), 5, 'Show the rest')}` : null}
    ${stopped.length ? html`<h3>Mail to prospects Orbit would not send yet: ${number(stopped.length)}</h3><ul>${stopped.map(({ person, event }) => html`<li>${said(person.name ?? person.email)}: “${said(event.title)}”. ${said(event.held)}.</li>`)}</ul>` : null}
    ${tools.letters ? html`<p>Mango does not record a letter as held back. A note on the letter may say so.</p>` : null}</section>`;
}

function plannedPerson(person, clock) {
  const standing = { contacted: 'already written to', unknown: 'not known, no log loaded', not_in_log: 'not in the loaded log' }[person.standing], when = send => clock.when({ at: send.at === null ? null : Date.parse(send.at), logDay: send.dayOnly });
  return fold(html`${said(person.name ?? person.email)} <span class="quiet">${standing}</span>`, html`<p class="quiet">${said(person.email)}</p><div class="sides">
    <section><h4>Would have been sent</h4><ul>${person.planned.map(send => html`<li><b>${said(send.step)}</b> ${when({ at: send.sendAt })}<br>“${said(send.subject)}”. ${planned[send.kind]}.${send.reason && html`<br>Why: ${said(send.reason)}`}${person.blocked && html`<br>Orbit would not send: ${said(person.blocked)}.`}${send.needsReview && html`<br>Needs review first: ${said(send.needsReview)}.`}</li>`)}</ul></section>
    <section><h4>What really happened</h4>${person.actual.length ? html`<ul>${person.actual.map(send => html`<li><b>${sources[send.source]}</b> ${when(send)}<br>${send.subject ? html`“${said(send.subject)}”` : 'Subject not in the log'}</li>`)}</ul>` : html`<p>${person.standing === 'unknown' ? 'Not known until a log is loaded.' : 'Nothing in the loaded log.'}</p>`}
    ${person.replies.length ? html`<p>They wrote back on ${person.replies.map(at => clock.date(Date.parse(at))).join(', ')}.</p>` : null}</section></div>`);
}

const orbitLink = page => URL.canParse(page) && new URL(page).protocol === 'https:' ? html`: <a href="${page}" rel="noreferrer">Before you switch on</a>` : null;
const noted = (part, clock) => part.notes.length ? fold('From your agent’s own notes', part.notes.map(note => noteLine(note, clock)), part.notes.length) : null;

export function everyMessage({ support, parts, plan, letterRows, tools: { letters, sales } }, clock) {
  const groups = support ? [...Object.entries(would).map(([key, title]) => [title, support.rows.filter(row => row.would === key)]), ['Not looked at yet', support.rows.filter(row => !row.would)]].filter(([, rows]) => rows.length) : [];
  const mangoRows = letterRows.filter(row => row.mango);
  return html`<section><h2>Every message</h2>
    ${groups.length ? html`<h3>Support replies</h3>${groups.map(([title, rows]) => fold(title, rows.map(row => messageLine(row, clock)), rows.length))}` : null}
    ${parts.letters.from.length ? html`<h3>Letters to subscribers</h3>${letters && html`<p>The words of a letter in Mango are on its own page, Switch on.</p>`}${mangoRows.length ? fold('Letters that would have gone out', mangoRows.map(row => letterCard(row, clock)), mangoRows.length) : null}${letters?.outside.length ? fold('Letters your scripts sent', html`<ul>${letters.outside.map(row => html`<li>“${said(row.subject ?? 'No subject')}” from ${said(row.source)}, ${clock.moment(Date.parse(row.first_sent_at))}: ${number(row.sent)} sent, ${number(row.refused)} refused, ${number(row.result_unknown)} not known</li>`)}</ul>`, letters.outside.length) : null}${noted(parts.letters, clock)}` : null}
    ${parts.sales.from.length ? html`<h3>Mail to prospects</h3>${plan && html`<p>The words of an email in Orbit are on its own page${orbitLink(sales.page)}.</p>`}${plan?.people.length ? fold('Person by person', plan.people.map(person => plannedPerson(person, clock)), plan.people.length) : null}${noted(parts.sales, clock)}` : null}
    ${parts.customers.from.length ? html`<h3>Messages to customers your agent would have started</h3>${noted(parts.customers, clock)}` : null}</section>`;
}
