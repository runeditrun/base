const same = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?;:,]+$/, '').trim();

/** What the agent asked for, in its own words. The same words in several tools are one need. */
function asked({ support, letters, sales }, totals) {
  const needs = new Map();
  const add = (text, tool, messages = 0) => {
    const key = same(text);
    if (!key) return;
    const need = needs.get(key) ?? { text: text.trim(), tools: new Set(), messages: 0 };
    need.tools.add(tool); need.messages += messages; needs.set(key, need);
  };
  if (support) {
    // Every recorded message is here, or else HappyToHelp's own list of its twenty most common needs is.
    if (totals.missing) for (const need of support.needs) add(need.text, 'support', need.count);
    else for (const turn of support.turns) if (turn.manager?.needs) add(turn.manager.needs, 'support', 1);
  }
  for (const text of letters?.needs ?? []) add(text, 'letters');
  for (const text of sales?.notes?.needs ?? []) add(text, 'sales');
  return [...needs.values()].map(need => ({ ...need, asked: true, tools: [...need.tools] })).sort((a, b) => b.tools.length - a.tools.length || b.messages - a.messages);
}

/** One list for the whole company, the things that make every number on the page safer first. */
export function needsFromOwner(answers, totals) {
  const { support, letters, sales } = answers;
  const need = (text, tools, messages = 0) => tools.some(Boolean) ? [{ text, tools: tools.filter(Boolean), messages }] : [];
  const noLetterLog = letters && !letters.totals.outside.loaded, noSalesLog = sales && !sales.logs.length;
  const scriptLetters = letters?.proposals.some(row => row.collision.with.some(mail => mail.from !== 'mango'));
  const partLetters = letters && !noLetterLog && (letters.loads.some(load => !load.complete || load.bad.length) || letters.proposals.some(row => row.collision.reasons.length));
  const partSales = sales && !noSalesLog && (sales.logs.some(log => log.untimed || log.reading.reports.some(report => report.kind !== 'repeated' && report.kind !== 'not_sent'))
    || sales.logs.every(log => !log.coveredTo || Date.parse(log.coveredTo) < Date.parse(sales.asOf)));
  return [
    ...need('Decide who writes from now on: your own scripts or these tools. Stop the scripts that do the same job before you switch on, or people hear from you twice.',
      [totals?.reply_outside && 'support', scriptLetters && 'letters', sales?.people.some(person => person.planned.length && person.standing === 'contacted') && 'sales']),
    ...need('Give your agent a list of what your own scripts have sent. Without it, nobody can say who has already been written to.', [noLetterLog && 'letters', noSalesLog && 'sales']),
    ...asked(answers, totals),
    ...need('Give your agent one last, complete list once those scripts have stopped. The lists loaded now have gaps.', [partLetters && 'letters', partSales && 'sales']),
    ...need('Say what happened to the customer messages nobody has an answer for. In HappyToHelp, open Reports, then Before you switch on.', [support && totals.unknown && 'support'], totals?.unknown),
    ...need('Set up the mail sender in Orbit, under Settings, Mail. Orbit cannot send yet.', [sales && !sales.senderReady && 'sales']),
  ];
}
