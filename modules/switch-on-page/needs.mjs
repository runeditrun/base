import { reasons } from './gaps.mjs';

const same = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?;:,]+$/, '').trim();

/** What the agent asked for, in its own words. The same words in several places are one need. */
function asked({ tools, support, evidence }) {
  const needs = new Map();
  const add = (text, from, messages = 0) => {
    const key = same(text);
    if (!key) return;
    const need = needs.get(key) ?? { text: text.trim(), from: new Set(), messages: 0 };
    need.from.add(from); need.messages += messages; needs.set(key, need);
  };
  if (tools.support) {
    // Every recorded message is here, or else HappyToHelp's own list of its twenty most common needs is.
    if (support.totals.missing) for (const need of tools.support.needs) add(need.text, 'happytohelp', need.count);
    else for (const row of support.rows) if (row.needs) add(row.needs, 'happytohelp', 1);
  }
  for (const text of tools.letters?.needs ?? []) add(text, 'mango');
  for (const text of tools.sales?.notes?.needs ?? []) add(text, 'orbit');
  for (const text of evidence?.needs ?? []) add(text, 'notes');
  return [...needs.values()].map(need => ({ ...need, asked: true, from: [...need.from] })).sort((a, b) => b.from.length - a.from.length || b.messages - a.messages);
}

/** One list for the whole company, the things that make every number on the page safer first. */
export function needsFromOwner(joined) {
  const { tools: { letters, sales }, support, evidence, sends, lists, why } = joined, totals = support?.totals;
  const need = (text, from, messages = 0) => from.some(Boolean) ? [{ text, from: from.filter(Boolean), messages }] : [];
  const noLetterLog = letters && !letters.totals.outside.loaded, noSalesLog = sales && !sales.logs.length;
  const scriptLetters = letters?.proposals.some(row => row.collision.with.some(mail => mail.from !== 'mango'));
  const partLetters = letters && !noLetterLog && (letters.loads.some(load => !load.complete || load.bad.length) || letters.proposals.some(row => row.collision.reasons.length));
  const partSales = sales && !noSalesLog && (sales.logs.some(log => log.untimed || log.reading.reports.some(report => report.kind !== 'repeated' && report.kind !== 'not_sent'))
    || sales.logs.every(log => !log.coveredTo || Date.parse(log.coveredTo) < Date.parse(sales.asOf)));
  // What the agent's own notes say of the messages that would have gone out.
  const noted = [...sends.map(send => send.event.note), ...lists.filter(note => note.goesOut)].filter(Boolean), open = noted.some(note => note.collides === 'unknown');
  const unanswered = why.find(row => row.reason === reasons.answer)?.amount ?? 0;
  return [
    ...need('Decide who writes from now on: your own scripts or these tools. Stop the scripts that do the same job before you switch on, or people hear from you twice.',
      [totals?.reply_outside && 'happytohelp', scriptLetters && 'mango', sales?.people.some(person => person.planned.length && person.standing === 'contacted') && 'orbit', noted.some(note => note.collides === 'yes') && 'notes']),
    ...need('Give your agent a list of what your own scripts have sent: who got which message, and when. Without it, nobody can say who has already been written to.',
      [noLetterLog && 'mango', noSalesLog && 'orbit', open && !evidence.scriptsRead.length && 'notes']),
    ...asked(joined),
    ...need('Give your agent one last, complete list once those scripts have stopped. The lists loaded now have gaps.', [partLetters && 'mango', partSales && 'orbit', open && evidence.scriptsRead.length && 'notes']),
    ...need('Say which of these customers were already answered another way. In HappyToHelp, open Reports, then Before you switch on.', [(unanswered || (totals?.missing && totals.unknown)) && 'happytohelp'], unanswered),
    ...need('Set up the mail sender in Orbit, under Settings, Mail. Orbit cannot send yet.', [sales && !sales.senderReady && 'orbit']),
  ];
}
