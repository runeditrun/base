import { readFileSync } from 'node:fs';
import { clock as clockIn, count, html, number, said, trusted } from './html.mjs';
import { everyMessage, firstFew, heldSection, letterCard, metKinds, metPerson, toolNames } from './messages.mjs';

const style = readFileSync(new URL('./page.css', import.meta.url), 'utf8');
const parts = { support: 'replies to customers', letters: 'letters to subscribers', sales: 'mail to prospects' };
const list = items => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
const figures = rows => html`<dl>${rows.filter(Boolean).map(([label, value]) => html`<div><dt>${label}</dt><dd>${typeof value === 'number' ? number(value) : value}</dd></div>`)}</dl>`;

function answer(joined) {
  const { met, unknown, sends, letterRows, totals } = joined, near = met.filter(row => row.withinDay).length;
  const checked = sends.length + (totals?.missingReplies ?? 0), clear = sends.filter(send => send.state === 'none').length;
  const letters = letterRows.filter(row => ['overlap', 'possible'].includes(row.collision.state)).length;
  const missing = Object.keys(parts).filter(tool => !joined[tool]);
  const headline = met.length ? `${joined.anonymous ? 'Up to ' : ''}${count(met.length, 'person', 'people')} would have heard from you more than once.`
    : letters ? `${count(letters, 'letter')} may have reached somebody twice.`
    : unknown || letterRows.some(row => row.collision.state === 'unknown') ? 'No double message was found, but not everything could be checked.'
    : checked || letterRows.length ? 'No double message was found in what was loaded.' : 'No message is recorded yet that would have gone out.';
  return html`<section class="answer"><h2>${headline}</h2>
    <ul>${met.length ? html`<li>${near === met.length ? 'All of them' : number(near)} within a day, or with two answers to the same question.${met.length > near ? ` ${number(met.length - near)} had been written to at another time.` : null}</li>` : null}
      ${checked ? html`<li>Of ${count(checked, 'reply or prospect email', 'replies and prospect emails')}: ${number(checked - unknown - clear)} would have met another message, <b>${number(unknown)} cannot be checked</b>, and nothing else was found for ${number(clear)}.</li>` : null}
      ${letters && met.length ? html`<li>${count(letters, 'letter')} to subscribers may also have reached somebody twice. Mango does not say who, so those people are not in the numbers above.</li>` : null}
      ${missing.length ? html`<li><b>This page says nothing about your ${list(missing.map(tool => parts[tool]))}</b>, because nothing from ${list(missing.map(tool => toolNames[tool]))} was given.</li>` : null}</ul>
    <p>Nothing was sent to make this page, and it switches nothing on. That stays your decision.</p></section>`;
}

function needs({ needs: rows, letters, totals, support }) {
  const unseen = support && totals.missing ? Math.max(0, totals.needs - support.needs.length) : 0;
  return html`<section><h2>What is needed from you first</h2>
    ${rows.length ? html`<ol class="needs">${rows.map(row => html`<li>${said(row.text)} <span class="quiet">${row.asked ? 'Your agent asks this for' : 'For'} ${list(row.tools.map(tool => toolNames[tool]))}${row.messages ? `, ${count(row.messages, 'message')}` : null}.</span></li>`)}</ol>` : html`<p>Nothing was asked for.</p>`}
    ${unseen ? html`<p>HappyToHelp holds ${count(unseen, 'more need')} than it returned here.</p>` : null}
    ${letters && !letters.needs ? html`<p><b>What Mango needs is not in this list.</b> Mango shows it only on its own page, Switch on.</p>` : null}</section>`;
}

function supportCard({ support, totals }, clock) {
  const times = support.turns.map(turn => turn.created_at);
  return html`<article class="card"><h3>Replies to customers <span class="quiet">HappyToHelp</span></h3>
    <p class="quiet">The last ${count(support.days, 'day')}${times.length ? `. The messages here are from ${clock.date(times.at(-1))} to ${clock.date(times[0])}` : null}.</p>
    <p>Your agent looked at ${number(totals.looked_at)} of ${count(totals.turns, 'customer message')}.</p>
    <div class="sides"><section><h4>Would have</h4>${figures([['Replied', totals.reply], ['Done something without replying', totals.act], ['Waited for you', totals.hold], ['Left it alone', totals.none], ['Not looked at', html`<span class="mark unsure">${number(totals.turns - totals.looked_at)}</span>`]])}</section>
    <section><h4>Really happened, for those looked at</h4>${figures([['Reply saved in HappyToHelp', totals.here], ['Answered somewhere else', totals.outside], ['Nobody answered', totals.not_answered], ['Not known', html`<span class="mark unsure">${number(totals.unknown)}</span>`]])}</section></div></article>`;
}

function lettersCard({ letters }, clock) {
  const { proposed, outside, mango } = letters.totals;
  return html`<article class="card"><h3>Letters to subscribers <span class="quiet">Mango</span></h3>
    <p class="quiet">${clock.date(Date.parse(letters.from))} to ${clock.date(Date.parse(letters.as_of))}.</p>
    <div class="sides"><section><h4>Would have been sent</h4>${figures([['Letters', proposed.messages], ['Emails in all', proposed.copies], proposed.uncounted && ['Letters nobody could count people for', html`<span class="mark unsure">${number(proposed.uncounted)}</span>`]])}</section>
    <section><h4>Really happened</h4>${outside.loaded ? figures([['Sent by your scripts', outside.sent], ['Refused', outside.refused], ['Not known', html`<span class="mark unsure">${number(outside.unknown)}</span>`]]) : html`<p><span class="mark unsure">No log was loaded</span></p><p>What your scripts sent is not known.</p>`}
      ${figures([['Sent by Mango', mango.sent], mango.unknown && ['Sent by Mango, result not known', mango.unknown]])}</section></div></article>`;
}

function salesCard({ sales, plan }, clock) {
  const now = Date.parse(sales.asOf), planned = plan.people.flatMap(person => person.planned), at = planned.map(send => send.sendAt && Date.parse(send.sendAt)).filter(Boolean).sort((a, b) => a - b);
  const earlier = at.filter(value => value < now).length, spans = sales.logs.flatMap(log => [log.coveredFrom, log.coveredTo]).filter(Boolean).map(value => Date.parse(value));
  return html`<article class="card"><h3>Mail to prospects <span class="quiet">Orbit</span></h3>
    <p class="quiet">The plan on ${clock.date(now)}${at.length ? `, with emails from ${clock.date(at[0])} to ${clock.date(at.at(-1))}` : null}.</p>
    ${sales.notes?.summary ? html`<p>Your agent’s plan: ${said(sales.notes.summary)}</p>` : null}
    ${plan.unread ? html`<p><b>${count(plan.unread, 'planned email')} not in this page.</b> Orbit returns the first 1,000.</p>` : null}
    ${sales.wholePlan ? null : html`<p><b>Orbit was asked about named people only.</b> The rest of its plan may be missing.</p>`}
    <div class="sides"><section><h4>Would have been sent</h4>${figures([['Emails planned', plan.sends], ['People', plan.people.length], ['With a time that has passed', earlier], ['Still to come', at.length - earlier], ['No time given', planned.length - at.length]])}</section>
    <section><h4>Really happened to those people</h4>${figures([['Already written to', plan.contacted], sales.logs.length ? ['Not in the loaded log', plan.notInLog] : ['Not known', html`<span class="mark unsure">${number(plan.unknown)}</span>`], ['Wrote back', plan.replied]])}
      ${sales.logs.length ? html`<p class="quiet">${spans.length ? `The log runs from ${clock.date(Math.min(...spans))} to ${clock.date(Math.max(...spans))}. Mail outside those dates, or in a gap between files, is not known.` : 'The log has no readable times.'}</p>` : html`<p><span class="mark unsure">No log was loaded</span></p>`}</section></div></article>`;
}

function compared(joined, clock) {
  const { support, letters, sales } = joined, days = letters && Math.round((Date.parse(letters.as_of) - Date.parse(letters.from)) / 86_400_000);
  return html`<section><h2>What would have gone out, beside what really happened</h2>
    ${support && letters && support.days !== days ? html`<p>HappyToHelp covers ${count(support.days, 'day')} and Mango ${count(days, 'day')}, so their numbers are not for the same time.</p>` : null}
    ${support && supportCard(joined, clock)}${letters && lettersCard(joined, clock)}${sales && salesCard(joined, clock)}
    ${letters?.totals.outside.loaded && sales?.logs.length ? html`<p>The same script mail can be in the logs of both Mango and Orbit, so this page never adds the two together.</p>` : null}</section>`;
}

function twice({ met, letterRows, anonymous }, clock) {
  const letters = letterRows.filter(row => row.collision.state !== 'clear' || row.others);
  return html`<section><h2>Who would have heard from you more than once</h2>
    ${met.length ? html`<p>Each person is here once, whichever tools the messages came from.${anonymous ? ` ${number(anonymous)} of these are support conversations without a known address, so one person with two of them would be here twice.` : null}</p>${Object.entries(metKinds).map(([kind, title]) => [title, met.filter(row => row.kind === kind)]).filter(([, rows]) => rows.length)
      .map(([title, rows]) => html`<h3>${title}: ${count(rows.length, 'person', 'people')}</h3>${firstFew(rows.map(row => metPerson(row, clock)), 3, 'Show the rest')}`)}` : html`<p>Nobody was found. The next part says what could not be checked.</p>`}
    ${letters.length ? html`<h3>Letters to look at</h3><p>Mango keeps back who a letter reaches, so letters are never added to the people above.</p>${firstFew(letters.map(row => letterCard(row, clock)), 3, 'Show the rest')}` : null}</section>`;
}

function unknowns(joined) {
  const { why, unknown, totals, support, letters, letterRows, sales, plan } = joined, listed = totals ? support.turns.filter(turn => !turn.manager).length : 0;
  const flows = letters?.customer_flows_not_compared, open = letterRows.filter(row => row.collision.state === 'unknown').length;
  const lines = [
    totals && totals.turns > totals.looked_at && html`<b>${count(totals.turns - totals.looked_at, 'customer message')} not looked at yet.</b> Nobody knows what your agent would have done.${listed ? ` ${number(listed)} of them can be read below.` : null}`,
    totals?.missing > 0 && html`<b>${count(totals.missing, 'recorded message')} not in the pages this was made from.</b> They are in the totals, and nowhere else here.`,
    support?.moved && html`<b>HappyToHelp changed while its pages were being read.</b> The totals are the latest it gave.`,
    open > 0 && html`<b>${count(open, 'letter')}</b> where Mango cannot say whether anybody was written to twice.`,
    flows > 0 && html`<b>${count(flows, 'automatic mail series', 'automatic mail series')} in Mango</b> not compared with anything.`,
    sales?.logs.some(log => log.untimed) && html`<b>${count(sales.logs.reduce((sum, log) => sum + log.untimed, 0), 'email')} in Orbit’s log without a time.</b>`,
    plan?.unread > 0 && html`<b>${count(plan.unread, 'planned email')}</b> Orbit did not return.`,
    sales?.logs.length > 0 && html`<b>Anything sent before Orbit’s log begins.</b>`,
    support && sales && html`<b>People who use more than one address.</b> They are matched by one address only.`,
    ...Object.keys(parts).filter(tool => !joined[tool]).map(tool => html`<b>Your ${parts[tool]}.</b> Nothing from ${toolNames[tool]} was given.`),
  ].filter(Boolean);
  return html`<section><h2>What this page cannot tell you</h2>
    ${unknown ? html`<h3>${count(unknown, 'reply or prospect email', 'replies and prospect emails')} that could not be checked</h3><p>Each is counted once, under the first reason.</p>${figures(why.map(({ reason, amount }) => [reason, amount]))}` : null}
    ${lines.length ? html`<h3>Also not known</h3><ul>${lines.map(line => html`<li>${line}</li>`)}</ul>` : null}</section>`;
}

export function page(joined, { now, timeZone }) {
  const clock = clockIn(timeZone);
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer">
<title>Before you switch on, ${clock.date(now)}</title><style>${trusted(style)}</style></head>
<body><main><header><h1>Before you switch on</h1><p>Made ${clock.moment(now)}. Times are for ${timeZone}. It holds customers’ own words, so keep it private.</p></header>
${answer(joined)}${needs(joined)}${compared(joined, clock)}${twice(joined, clock)}${heldSection(joined, clock)}${unknowns(joined)}${everyMessage(joined, clock)}</main></body></html>
`.text;
}
