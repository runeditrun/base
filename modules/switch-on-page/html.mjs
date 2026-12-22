class Markup { constructor(text) { this.text = text; } }

// Control characters would vanish or upset the reader; a visible mark keeps the text honest.
const escape = value => String(value).replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '\ufffd')
  .replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
const render = value => value instanceof Markup ? value.text : Array.isArray(value) ? value.map(render).join('')
  : value === null || value === undefined || value === false ? '' : escape(value);

/** Everything put into this template becomes plain text, unless another html`` made it. */
export const html = (parts, ...values) => new Markup(parts.reduce((text, part, index) => text + render(values[index - 1]) + part));
/** For this module's own stylesheet only. */
export const trusted = text => new Markup(text);

/** Somebody's own words inside a sentence, kept from turning the text around them. */
export const said = text => html`<bdi>${text}</bdi>`;
export const words = text => html`<div class="words" dir="auto" tabindex="0" role="group" aria-label="The words">${text}</div>`;
export const number = value => value.toLocaleString('en-GB');
export const count = (value, one, many = `${one}s`) => `${number(value)} ${value === 1 ? one : many}`;
export const list = items => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

export const fold = (title, body, amount) => html`<details><summary><span>${title}</span>${amount === undefined ? null : html` <span class="amount">${number(amount)}</span>`}</summary><div class="fold">${body}</div></details>`;
/** The first few in sight, the rest one click away. */
export const firstFew = (rows, show, more) => [rows.slice(0, show), rows.length > show && fold(more, rows.slice(show), rows.length - show)];
/** Numbers beside their names. A name given without a number is left out. */
export const figures = rows => html`<dl>${rows.filter(Boolean).map(([label, value, unsure]) => html`<div><dt>${label}</dt><dd>${unsure && value ? html`<span class="mark unsure">${number(value)}</span>` : number(value)}</dd></div>`)}</dl>`;

export function clock(timeZone) {
  const moment = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const date = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' });
  const day = text => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(Date.parse(`${text}T12:00:00Z`));
  return {
    moment: at => moment.format(at), date: at => date.format(at),
    /** A message's own time, saying so where only the day is known, or nothing. */
    when: ({ at, day: only, logDay }) => at === null ? 'No time given' : only ? `${day(only)}, time not given` : logDay ? `${date.format(at)}, time not in the log` : moment.format(at),
  };
}
