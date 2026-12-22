import { readFileSync } from 'node:fs';
import { compared, originNames } from './cards.mjs';
import { clock as clockIn, count, figures, fold, html, list, number, said, trusted } from './html.mjs';
import { letterIsTwice } from './letters.mjs';
import { everyMessage, heldSection, metKinds, twiceSection } from './messages.mjs';
import { isTest } from './noted.mjs';

const style = readFileSync(new URL('./page.css', import.meta.url), 'utf8');
const partNames = { support: 'replies to customers', letters: 'letters to subscribers', sales: 'mail to prospects' };
const missingParts = ({ parts }) => list(Object.keys(partNames).filter(part => !parts[part].from.length).map(part => partNames[part]));

/** What would have gone out and what would have come to the owner, in one sentence. */
function goesOut({ support, sends, letterRows, held }) {
  const to = (part, test = () => true) => sends.filter(({ event }) => event.part === part && test(event)).length;
  const letters = letterRows.filter(row => row.mango || row.note.part === 'letters').length, lists = letterRows.length - letters, others = to('support', event => !event.reply) + to('customers');
  const sent = [[to('sales'), 'email', 'to prospects'], [letters, 'letter', 'to subscribers'], [to('letters'), 'email', 'to single subscribers'], [others, 'other message', 'to customers'], [lists, 'message', 'to other lists']].filter(([amount]) => amount).map(([amount, what, whom]) => `${count(amount, what)} ${whom}`);
  const replies = support?.totals.reply, waiting = held.filter(item => item.waits).length;
  const did = [replies && `answered ${count(replies, 'customer message')}`, sent.length && `sent ${list(sent)}`, waiting && `left ${number(waiting)} for you to decide`].filter(Boolean);
  if (!did.length) return 'No message is recorded yet that would have gone out.';
  return `Switched on, your agent would have ${sent.length > 1 && did.length > 1 ? `${did.slice(0, -1).join(', ')}, and ${did.at(-1)}` : list(did)}.`;
}

function doubles({ met, anonymous, letterRows, unknown, checked }) {
  if (met.length) return `${anonymous ? 'Up to ' : ''}${count(met.length, 'person', 'people')} would have heard from you more than once.`;
  const letters = letterRows.filter(letterIsTwice).length;
  if (letters) return `${count(letters, 'letter')} may have reached somebody twice.`;
  if (unknown || letterRows.some(row => row.state === 'unknown')) return 'No double message was found, but not everything could be checked.';
  return checked || letterRows.length ? 'No double message was found in what was loaded.' : null;
}

const whatOf = ({ sends }) => sends.every(send => send.event.reply) ? 'answer' : 'message';
/** The answer, short enough that what the owner must do is in sight below it. */
function answer(joined) {
  const { unknown, checked, why } = joined, found = doubles(joined);
  return html`<section class="answer"><h2>${goesOut(joined)}</h2>${found && html`<p class="verdict">${found}</p>`}
    ${unknown ? html`<p><b>${number(unknown)} of ${count(checked, whatOf(joined))} cannot be checked yet.</b> ${why.length > 1 ? 'Most often: ' : null}${why[0].reason}</p>` : null}
    <p class="quiet">Nothing was sent to make this page, and it switches nothing on.</p></section>`;
}

/** The rest of the first numbers: what was found, and how much of the company they are about. */
function behind(joined) {
  const { met, checked, sends, letterRows, held, support, evidence } = joined, clear = sends.filter(send => send.state === 'none').length, letters = letterRows.filter(letterIsTwice).length;
  const missing = missingParts(joined), kept = held.filter(item => !item.waits).length, tests = evidence?.turns.filter(isTest).length, unread = support ? support.totals.turns - support.totals.looked_at : 0;
  const kinds = Object.entries(metKinds).map(([kind, [, text]]) => [met.filter(row => row.kind === kind).length, text]).filter(([amount]) => amount);
  const lines = [
    ...kinds.map(([amount, text]) => `${count(amount, 'person', 'people')} ${text}.`),
    letters > 0 && met.length > 0 && `${count(letters, 'letter')} may also have reached somebody twice. Nobody can say who, so those people are not in the number above.`,
    clear > 0 && `For ${number(clear)} of ${count(checked, whatOf(joined))}, nothing else was found.`,
    kept > 0 && `${count(kept, 'more message')} would have been held back for another reason.`,
    unread > 0 && `Your agent has not looked at ${number(unread)} of ${count(support.totals.turns, 'customer message')} yet.`,
    tests > 0 && `${count(tests, 'message')} in these numbers ${tests === 1 ? 'is a test' : 'are tests'}.`,
    missing && `This page says nothing about your ${missing}: nobody has given anything about ${missing.includes(' and ') ? 'them' : 'that'} yet.`,
  ].filter(Boolean);
  return lines.length ? html`<section><h2>Behind these numbers</h2><ul>${lines.map(line => html`<li>${line}</li>`)}</ul></section>` : null;
}

function askedBy({ asked, from, messages }) {
  const tools = list(from.filter(origin => origin !== 'notes').map(origin => originNames[origin])), start = asked ? 'Your agent asks this' : tools ? 'For' : 'From your agent’s own notes';
  return `${start}${tools ? `${asked ? ' for' : ''} ${tools}` : ''}${messages ? `, ${count(messages, 'message')}` : ''}.`;
}

const shownNeeds = 8;
function needs({ needs: rows, tools, support }) {
  const unseen = tools.support && support.totals.missing ? Math.max(0, tools.support.totals.needs - tools.support.needs.length) : 0;
  const line = row => html`<li>${said(row.text)} <span class="quiet">${askedBy(row)}</span></li>`;
  return html`<section><h2>What is needed from you first</h2>
    ${rows.length ? html`<ol class="needs">${rows.slice(0, shownNeeds).map(line)}</ol>${rows.length > shownNeeds ? fold('Less pressing', html`<ol class="needs" start="${shownNeeds + 1}">${rows.slice(shownNeeds).map(line)}</ol>`, rows.length - shownNeeds) : null}` : html`<p>Nothing was asked for.</p>`}
    ${unseen ? html`<p>HappyToHelp holds ${count(unseen, 'more need')} than it returned here.</p>` : null}
    ${tools.letters && !tools.letters.needs ? html`<p><b>What Mango needs is not in this list.</b> Mango shows it only on its own page, Switch on.</p>` : null}</section>`;
}

function unknowns(joined) {
  const { why, unknown, support, parts, perhaps, letterRows, plan, lists, tools: { letters, sales } } = joined, totals = support?.totals, readable = support?.rows.filter(row => !row.would).length;
  const flows = letters?.customer_flows_not_compared, open = letterRows.filter(row => row.state === 'unknown').length, undated = lists.filter(note => note.goesOut && !note.sendAt).length, missing = missingParts(joined);
  const twins = (amount, tool) => amount > 0 && html`<b>${count(amount, 'message')} in your agent’s own notes may be in ${tool} too.</b> The two do not name the same message, so nobody can say, and both are counted.`;
  const lines = [
    totals && totals.turns > totals.looked_at && html`<b>${count(totals.turns - totals.looked_at, 'customer message')} not looked at yet.</b> Nobody knows what your agent would have done.${readable ? ` ${number(readable)} of them can be read below.` : null}`,
    totals?.missing > 0 && html`<b>${count(totals.missing, 'recorded message')} not in the pages this was made from.</b> They are in the totals, and nowhere else here.`,
    totals?.unjudged > 0 && html`<b>${count(totals.unjudged, 'customer message')} your agent could not judge</b> from what it could read.`,
    twins(support?.perhaps, 'HappyToHelp'), twins(perhaps.sales, 'Orbit'), twins(perhaps.letters, 'Mango'),
    joined.tools.support?.moved && html`<b>HappyToHelp changed while its pages were being read.</b> The totals are the latest it gave.`,
    open > 0 && html`<b>${count(open, 'letter')}</b> where nobody can say whether anybody was written to twice.`,
    undated > 0 && html`<b>${count(undated, 'letter')} without a time.</b> Nobody can say which other messages were near.`,
    flows > 0 && html`<b>${count(flows, 'automatic mail series', 'automatic mail series')} in Mango</b> not compared with anything.`,
    sales?.logs.some(log => log.untimed) && html`<b>${count(sales.logs.reduce((sum, log) => sum + log.untimed, 0), 'email')} in Orbit’s log without a time.</b>`,
    plan?.unread > 0 && html`<b>${count(plan.unread, 'planned email')}</b> Orbit did not return.`,
    sales?.logs.length > 0 && html`<b>Anything sent before Orbit’s log begins.</b>`,
    Object.values(parts).filter(part => part.from.length).length > 1 && html`<b>People who use more than one address.</b> They are matched by one address only.`,
    missing && html`<b>Your ${missing}.</b> Nobody has given anything about ${missing.includes(' and ') ? 'them' : 'that'} yet.`,
  ].filter(Boolean);
  return html`<section><h2>What this page cannot tell you</h2>
    ${unknown ? html`<h3>${count(unknown, 'message')} to one person that could not be checked</h3><p>Each is counted once, under the first reason.</p>${figures(why.map(({ reason, amount }) => [reason, amount]))}` : null}
    ${lines.length ? html`<h3>Also not known</h3><ul>${lines.map(line => html`<li>${line}</li>`)}</ul>` : null}</section>`;
}

export function page(joined, { now, timeZone }) {
  const clock = clockIn(timeZone);
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer">
<title>Before you switch on, ${clock.date(now)}</title><style>${trusted(style)}</style></head>
<body><main><header><h1>Before you switch on</h1><p class="quiet">Made ${clock.moment(now)}. Times are for ${timeZone}. It holds customers’ own words, so keep it private.</p></header>
${answer(joined)}${needs(joined)}${behind(joined)}${compared(joined, clock, now)}${twiceSection(joined, clock)}${heldSection(joined, clock)}${unknowns(joined)}${everyMessage(joined, clock)}</main></body></html>
`.text;
}
