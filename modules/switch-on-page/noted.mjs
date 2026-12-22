// The words for one message out of the agent's own notes: what happened, and how far its judgment can be trusted.
import { opening } from './support.mjs';
import { count, fold, html, said, words } from './html.mjs';

const answers = { yes: 'yes', no: 'no', unknown: 'not known' };
const did = { reply: 'Would have been sent', send: 'Would have been sent', do: 'Would have done something without writing', pass: 'Would have waited for you', hold: 'Would have been kept unsent', nothing: 'Would have done nothing', unknown: 'Your agent could not judge this one' };
const seen = { yes: 'Your agent had read what really happened before it wrote this, so it is no test of its own judgment.', no: 'Your agent wrote this before it saw what really happened.' };
const judged = { same: 'the same', partly: 'partly the same', different: 'different', unknown: 'not judged' };
const collisions = { yes: 'It would have met something already sent.', no: 'Your agent found nothing already sent that it would have repeated or crossed.', unknown: 'Not known whether it would have met something already sent.' };
const kinds = { test: 'This is a test, not a real customer.', unknown: 'Not known whether this is real or a test.' };

export const isTest = note => note?.kind === 'test';
export const noteTitle = note => opening(note.words ?? note.customer) ?? 'No words were noted';

/** Four separate facts. None of them stands for another: an answer on record may never have been delivered. */
export function noteHappened({ actual }, clock) {
  const { recorded, attempted, held, delivered, when, by } = actual;
  return html`${[recorded, attempted, held, delivered].every(fact => fact === 'unknown') ? html`<p><b>Not known.</b> Your agent could not tell what was sent.</p>`
    : html`<p>On record: <b>${answers[recorded]}</b>. Mail tried: ${answers[attempted]}. Kept back: ${answers[held]}. Delivered: ${answers[delivered]}.</p>`}
    ${by || when ? html`<p class="quiet">${by ? html`By ${said(by)}. ` : null}${when ? clock.when(when) : null}</p>` : null}${actual.words && words(actual.words)}${actual.note && html`<p>${said(actual.note)}</p>`}`;
}

export function noteJudgment(note) {
  const contradicts = note.actual.recorded === 'no' && (note.actual.delivered === 'yes' || note.actual.words);
  return html`${note.goesOut || note.collidesWhy ? html`<p>${collisions[note.collides]} ${note.collidesWhy && said(note.collidesWhy)}</p>` : null}
    <ul class="quiet">${[
      note.unfounded && 'Your agent gave a yes or no without naming anything it had read, so this counts as not known.',
      contradicts && 'The notes say nothing is on record and also that something was sent, so what happened counts as not known.',
      (note.same !== 'unknown' || note.sameNote) && html`Beside what happened: ${judged[note.same]}.${note.sameNote && html` ${said(note.sameNote)}`}`,
      note.words && note.action !== 'nothing' && seen[note.seen], kinds[note.kind] && html`${kinds[note.kind]}${note.kindWhy && html` ${said(note.kindWhy)}`}`,
      note.gaps && html`What is missing: ${said(note.gaps)}`, note.leftOut.length > 0 && `Left out, because it was not text: ${note.leftOut.join(', ')}.`,
      html`From your agent’s own notes${note.source || note.desk ? html`, read in ${said(note.source ?? note.desk)}` : ''}.`,
    ].filter(Boolean).map(line => html`<li>${line}</li>`)}</ul>`;
}

export const audience = note => html`${note.to ? said(note.to) : { prospect: 'Prospects', subscriber: 'Subscribers' }[note.outbound] ?? 'Customers'}${note.list ? `: ${note.people === null ? 'how many people is not known' : count(note.people, 'person', 'people')}` : null}`;

/** One message the agent would have started, whether to one person or to a list. */
export function noteLine(note, clock) {
  return fold(html`${said(noteTitle(note))} <span class="quiet">${audience(note)}. ${clock.when(note.sendAt ?? { at: null })}${isTest(note) ? ', a test' : null}</span>`, html`<div class="sides">
    <section><h4>Your agent</h4><p><b>${did[note.action]}</b></p>${note.words && words(note.words)}${note.why && html`<p>${said(note.why)}</p>`}</section>
    <section><h4>What really happened</h4>${noteHappened(note, clock)}</section></div>${noteJudgment(note)}`);
}
