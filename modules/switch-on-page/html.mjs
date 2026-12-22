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

export function clock(timeZone) {
  const moment = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const date = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' });
  return { moment: at => moment.format(at), date: at => date.format(at) };
}
