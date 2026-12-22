// One card for each part of the company: what would have gone out, beside what really happened.
import { count, figures, html, list, number, said } from './html.mjs';
import { address } from './match.mjs';
import { isTest } from './noted.mjs';
import { wentOut } from './people.mjs';

export const originNames = { happytohelp: 'HappyToHelp', mango: 'Mango', orbit: 'Orbit', notes: 'your agent’s own notes' };
const time = value => Date.parse(value);
const amount = (notes, test) => notes.filter(test).length;

const heading = (title, part) => html`<h3>${title} <span class="quiet">from ${list(part.from.map(origin => originNames[origin]))}</span></h3>`;

/** Where the agent read what no tool holds, in its own words. */
function readIn(notes) {
  const places = [...new Set(notes.map(note => note.source ?? note.desk).filter(Boolean))];
  return places.length ? html`, read in ${places.slice(0, 3).map((place, index) => [index ? ', ' : null, said(place)])}${places.length > 3 ? ` and ${number(places.length - 3)} more` : null}` : null;
}

function supportCard({ support, parts, tools }, clock) {
  const { totals } = support, times = support.rows.filter(row => row.at !== null).map(row => (row.at + row.until) / 2), noted = parts.support.notes.length;
  return html`<article class="card">${heading('Replies to customers', parts.support)}
    <p class="quiet">${tools.support ? `HappyToHelp covers the last ${count(tools.support.days, 'day')}. ` : null}${times.length ? `The messages here are from ${clock.date(Math.min(...times))} to ${clock.date(Math.max(...times))}.` : null}</p>
    <p>Your agent looked at ${number(totals.looked_at)} of ${count(totals.turns, 'customer message')}.${tools.support && noted ? html` ${number(noted)} of them ${noted === 1 ? 'comes' : 'come'} from its own notes${readIn(parts.support.notes)}.` : null}${support.both ? ` ${count(support.both, 'message')} of its notes ${support.both === 1 ? 'is' : 'are'} in HappyToHelp too, and ${support.both === 1 ? 'counts' : 'count'} once.` : null}${support.differ ? ` The two disagree on ${number(support.differ)} of those, and HappyToHelp’s record counts.` : null}</p>
    ${!tools.support && noted ? html`<p class="quiet">From its own notes${readIn(parts.support.notes)}.</p>` : null}
    <div class="sides"><section><h4>Would have</h4>${figures([['Replied', totals.reply], totals.send && ['Sent another message', totals.send], ['Done something without replying', totals.act], ['Waited for you', totals.hold], totals.kept && ['Kept it unsent for another reason', totals.kept], ['Left it alone', totals.none], totals.unjudged && ['Could not judge', totals.unjudged, true], totals.turns > totals.looked_at && ['Not looked at', totals.turns - totals.looked_at, true]])}</section>
    <section><h4>Really happened, for those looked at</h4>${figures([tools.support && ['Reply saved in HappyToHelp', totals.here], [tools.support ? 'Answered somewhere else' : 'Answered at the time', totals.outside], ['Nobody answered', totals.not_answered], ['Not known', totals.unknown, true]])}</section></div></article>`;
}

/** What the agent's notes say became of the messages it would have started. */
const outcome = notes => figures([['Sent at the time', amount(notes, note => wentOut(note.actual))], ['Nothing on record', amount(notes, note => !wentOut(note.actual) && note.actual.recorded === 'no')], ['Not known', amount(notes, note => !wentOut(note.actual) && note.actual.recorded !== 'no'), true]]);
/** What the agent would not have sent, where its notes hold any. */
const unsent = notes => [['Waited for you', 'pass'], ['Kept unsent for another reason', 'hold'], ['Something else, or nothing', 'do', 'nothing'], ['Could not judge', 'unknown']]
  .map(([label, ...actions]) => [label, amount(notes, note => actions.includes(note.action)), actions[0] === 'unknown']).filter(([, value]) => value);
const fromNotes = (notes, others) => notes.length ? html`<p>${others ? html`${count(notes.length, 'message')} of these ${notes.length === 1 ? 'comes' : 'come'} from your agent’s own notes` : html`Your agent wrote ${notes.length === 1 ? 'this' : 'these'} down in its own notes`}${readIn(notes)}. ${others ? 'What the notes say happened:' : null}</p>${others ? outcome(notes) : null}` : null;

function lettersCard({ tools: { letters }, parts }, clock) {
  const { notes } = parts.letters, out = notes.filter(note => note.goesOut), proposed = letters?.totals.proposed, unsized = amount(out, note => note.people === null) + (proposed?.uncounted ?? 0);
  return html`<article class="card">${heading('Letters to subscribers', parts.letters)}
    ${letters ? html`<p class="quiet">Mango covers ${clock.date(time(letters.from))} to ${clock.date(time(letters.as_of))}.</p>` : fromNotes(notes, false)}
    <div class="sides"><section><h4>Would have been sent</h4>${figures([['Letters', (proposed?.messages ?? 0) + out.length], ['Emails in all', (proposed?.copies ?? 0) + out.reduce((sum, note) => sum + (note.people ?? 0), 0)], unsized && ['Letters nobody could count people for', unsized, true], ...unsent(notes)])}</section>
    <section><h4>Really happened</h4>${!letters ? outcome(notes) : html`${letters.totals.outside.loaded ? figures([['Sent by your scripts', letters.totals.outside.sent], ['Refused', letters.totals.outside.refused], ['Not known', letters.totals.outside.unknown, true]]) : html`<p><span class="mark unsure">No log was loaded</span></p><p>What your scripts sent is not known.</p>`}
      ${figures([['Sent by Mango', letters.totals.mango.sent], letters.totals.mango.unknown && ['Sent by Mango, result not known', letters.totals.mango.unknown]])}`}</section></div>${letters ? fromNotes(notes, true) : null}</article>`;
}

function salesCard({ tools: { sales }, plan, parts }, clock, now) {
  const { notes } = parts.sales, out = notes.filter(note => note.goesOut && !note.list), lists = notes.filter(note => note.goesOut && note.list), asOf = sales ? time(sales.asOf) : now;
  const planned = plan?.people.flatMap(person => person.planned) ?? [], at = [...planned.map(send => send.sendAt && time(send.sendAt)), ...out.map(note => note.sendAt?.until)], timed = at.filter(Boolean), earlier = timed.filter(value => value < asOf).length;
  const named = new Set([...(plan?.people ?? []).map(person => address(person.email)), ...out.map(note => note.recipient.length === 1 ? note.recipient[0] : note.place)]);
  const spans = sales?.logs.flatMap(log => [log.coveredFrom, log.coveredTo]).filter(Boolean).map(time) ?? [], orbitTimes = planned.map(send => send.sendAt && time(send.sendAt)).filter(Boolean);
  return html`<article class="card">${heading('Mail to prospects', parts.sales)}
    ${sales ? html`<p class="quiet">Orbit’s plan on ${clock.date(asOf)}${orbitTimes.length ? `, with emails from ${clock.date(Math.min(...orbitTimes))} to ${clock.date(Math.max(...orbitTimes))}` : null}.</p>` : fromNotes(notes, false)}
    ${sales?.notes?.summary ? html`<p>Your agent’s plan: ${said(sales.notes.summary)}</p>` : null}
    ${plan?.unread ? html`<p><b>${count(plan.unread, 'planned email')} not in this page.</b> Orbit returns the first 1,000.</p>` : null}
    ${sales && !sales.wholePlan ? html`<p><b>Orbit was asked about named people only.</b> The rest of its plan may be missing.</p>` : null}
    <div class="sides"><section><h4>Would have been sent</h4>${figures([['Emails to one person', (plan?.sends ?? 0) + out.length], ['People', named.size], sales && ['With a time that has passed', earlier], sales && ['Still to come', timed.length - earlier], (sales || at.length > timed.length) && ['No time given', at.length - timed.length], lists.length && ['Emails to a list', lists.length], ...unsent(notes)])}</section>
    <section><h4>Really happened${sales ? ' to those people' : null}</h4>${!sales ? outcome(notes) : html`${figures([['Already written to', plan.contacted], sales.logs.length ? ['Not in the loaded log', plan.notInLog] : ['Not known', plan.unknown, true], ['Wrote back', plan.replied]])}
      ${sales.logs.length ? html`<p class="quiet">${spans.length ? `The log runs from ${clock.date(Math.min(...spans))} to ${clock.date(Math.max(...spans))}. Mail outside those dates, or in a gap between files, is not known.` : 'The log has no readable times.'}</p>` : html`<p><span class="mark unsure">No log was loaded</span></p>`}`}</section></div>${sales ? fromNotes(notes, true) : null}</article>`;
}

function customersCard({ parts: { customers } }) {
  const { notes } = customers;
  return html`<article class="card">${heading('Messages to customers your agent would have started', customers)}${fromNotes(notes, false)}
    <div class="sides"><section><h4>Would have been sent</h4>${figures([['Messages', amount(notes, note => note.goesOut)], ...unsent(notes)])}</section><section><h4>Really happened</h4>${outcome(notes)}</section></div></article>`;
}

/** How far to trust the notes: what they were made from, and how many drafts came after the real answer. */
function restsOn({ evidence: { turns, readNotes, scriptsRead } }) {
  const drafts = turns.filter(note => note.words && !['nothing', 'unknown'].includes(note.action)), late = amount(drafts, note => note.seen === 'yes'), unsaid = amount(drafts, note => note.seen === 'unknown');
  const tests = amount(turns, isTest), unsure = amount(turns, note => note.kind === 'unknown');
  return html`<article class="card"><h3>What your agent’s own notes rest on</h3>
    ${readNotes.map(note => html`<p>What it read: ${said(note)}</p>`)}
    <p>${scriptsRead.length ? html`Read of what your scripts sent: ${said(scriptsRead.join('; '))}` : 'It names nothing it read of what your scripts sent.'}</p>
    ${drafts.length ? html`<p>${late ? `Of its ${count(drafts.length, 'draft')} here, ${number(late)} ${late === 1 ? 'was' : 'were'} written after it had read what really happened, so ${late === 1 ? 'it is' : 'they are'} no test of its own judgment.` : null}${unsaid ? ` It does not say whether it had read that first for ${number(unsaid)} of ${count(drafts.length, 'draft')}.` : null}</p>` : null}
    ${tests || unsure ? html`<p>${tests ? `${count(tests, 'message')} in the notes ${tests === 1 ? 'is a test and is' : 'are tests and are'} in the numbers.` : null}${unsure ? ` For ${number(unsure)} it does not know whether ${unsure === 1 ? 'it is' : 'they are'} real or a test.` : null}</p>` : null}</article>`;
}

export function compared(joined, clock, now) {
  const { support, letters } = joined.tools, { parts, evidence } = joined, days = letters && Math.round((time(letters.as_of) - time(letters.from)) / 86_400_000);
  return html`<section><h2>What would have gone out, beside what really happened</h2>
    ${support && letters && support.days !== days ? html`<p>HappyToHelp covers ${count(support.days, 'day')} and Mango ${count(days, 'day')}, so their numbers are not for the same time.</p>` : null}
    ${joined.support && supportCard(joined, clock)}${parts.letters.from.length ? lettersCard(joined, clock) : null}${parts.sales.from.length ? salesCard(joined, clock, now) : null}${parts.customers.from.length ? customersCard(joined) : null}${evidence && restsOn(joined)}
    ${letters?.totals.outside.loaded && joined.tools.sales?.logs.length ? html`<p>The same script mail can be in the logs of both Mango and Orbit, so this page never adds the two together.</p>` : null}</section>`;
}
