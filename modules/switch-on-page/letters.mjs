// One message to a list: a letter Mango knows of, or one out of the agent's own notes.
import { count, html, number, said } from './html.mjs';
import { audience, noteHappened, noteJudgment, noteTitle } from './noted.mjs';

const marks = {
  overlap: ['warn', 'Another planned letter reaches the same people'], possible: ['warn', 'May have reached people who had already been written to'],
  met: ['warn', 'Would have met something already sent'], unknown: ['unsure', 'Not known who had already been written to'], clear: ['fine', 'Nobody written to twice was found'],
};
export const letterIsTwice = row => ['overlap', 'possible', 'met'].includes(row.state);

function mangoLetter({ mango: row }, clock) {
  const { collision } = row, day = at => clock.moment(Date.parse(at));
  return html`<p class="quiet">${row.kind === 'welcome' ? 'Welcome mail, ' : null}${day(row.would_send_from)}${row.would_send_to === row.would_send_from ? null : ` to ${day(row.would_send_to)}`}. To ${said(row.audience)}: ${row.people === null ? 'people not counted' : count(row.people, 'person', 'people')}${row.people !== null && row.counted_by === 'you' ? ' (your agent’s own number)' : null}.</p>
    ${collision.own_plan.map(plan => html`<p>${count(plan.people, 'person', 'people')} would also have got “${said(plan.subject)}” on ${day(plan.would_send_from)}.</p>`)}
    ${collision.with.map(mail => html`<p>“${said(mail.subject ?? 'No subject')}” went out from ${mail.from === 'mango' ? 'Mango' : said(mail.from)} on ${day(mail.first_sent_at)}: ${number(mail.sent)} sent${mail.result_unknown ? `, ${number(mail.result_unknown)} not known` : null}.</p>`)}
    ${collision.with.length && collision.people_at_most !== null ? html`<p>At most ${count(collision.people_at_most, 'person', 'people')} got both, and it can be none. Mango’s own page, Switch on, has the exact number.</p>` : null}
    ${collision.reasons.length ? html`<p>Not known: ${said(collision.reasons.join(' '))}</p>` : null}${row.note ? html`<p>Your agent’s note: ${said(row.note)}</p>` : null}`;
}

export function letterCard(row, clock) {
  const { mango, note, state, others } = row, [tone, label] = marks[state];
  return html`<article class="card"><h3>${said(mango ? mango.subject : noteTitle(note))}</h3><p class="mark ${tone}">${label}</p>
    ${mango ? mangoLetter(row, clock) : html`<p class="quiet">${clock.when(row)}. ${audience(note)}.</p>${noteJudgment(note)}<h4>What really happened</h4>${noteHappened(note, clock)}`}
    ${others ? html`<p>Within a day, ${count(others, 'person', 'people')} would have had a message of their own. Nobody can say whether they also get this letter.</p>` : null}</article>`;
}
