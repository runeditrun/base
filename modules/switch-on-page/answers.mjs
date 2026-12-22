// Reads the saved answers of the three tools' switch-on reads and the agent's own evidence file. One that is not exactly
// what the page needs is refused, by file number and field name only: what it holds is customer text.
import { joinEvidence, readEvidence } from './evidence.mjs';

export class Refused extends Error {}

const oneOf = (...values) => new Set(values);
const maybe = shape => ({ maybe: shape });
const outcome = { state: oneOf('answered', 'not_answered'), text: 'text', at: maybe('time'), recorded_by: maybe('text') };
const outsideMail = { subject: maybe('text'), first_sent_at: 'instant', last_sent_at: 'instant', sent: 'count', result_unknown: 'count' };

const shapes = {
  // happytohelp.switch_on.read. `actual` is left out of the not_looked view.
  support: {
    days: 'count', view: 'text', next_page: maybe('count'), needs: [{ text: 'text', count: 'count' }],
    totals: Object.fromEntries(['turns', 'looked_at', 'reply', 'act', 'hold', 'none', 'here', 'outside', 'not_answered', 'unknown', 'reply_outside', 'needs'].map(name => [name, 'count'])),
    turns: [{
      message_id: 'text', conversation_id: 'text', subject: maybe('text'), created_at: 'time', customer: maybe('text'),
      manager: maybe({ would: oneOf('reply', 'act', 'hold', 'none'), reply: 'text', action: 'text', needs: 'text', recorded_at: 'time' }),
    }],
  },
  actual: {
    state: oneOf('answered_here', 'answered_outside', 'not_answered', 'unknown'), outside: maybe(outcome),
    reply: maybe({ by: 'text', text: maybe('text'), at: 'time', email: maybe({ state: 'text' }) }),
  },
  // happytohelp.conversations.list with happytohelp.people.read: who wrote, which the switch-on read does not say.
  customers: { conversations: [{ id: 'text' }] },
  requester: maybe({ name: maybe('text'), email: maybe('text') }),
  // mango.switchon.read
  letters: {
    as_of: 'instant', from: 'instant', customer_flows_not_compared: 'count',
    totals: {
      proposed: { messages: 'count', copies: 'count', uncounted: 'count' },
      outside: { loaded: 'flag', messages: 'count', sent: 'count', refused: 'count', unknown: 'count' },
      mango: { messages: 'count', sent: 'count', unknown: 'count' },
    },
    proposals: [{
      ref: 'text', kind: oneOf('issue', 'welcome'), subject: 'text', audience: 'text', would_send_from: 'instant', would_send_to: 'instant',
      people: maybe('count'), counted_by: oneOf('mango', 'you'), note: 'text',
      collision: {
        state: oneOf('clear', 'possible', 'overlap', 'unknown'), people_at_most: maybe('count'), reasons: ['text'],
        own_plan: [{ subject: 'text', would_send_from: 'instant', people: 'count' }],
        with: [{ from: 'text', ...outsideMail }],
      },
    }],
    outside: [{ source: 'text', refused: 'count', ...outsideMail }],
    mango: [{ subject: maybe('text'), first_sent_at: 'instant', sent: 'count', result_unknown: 'count' }],
    loads: [{ source: 'text', from: maybe('instant'), to: maybe('instant'), complete: 'flag', bad: [{ reason: 'text', count: 'count' }] }],
  },
  // mango.switchon.record, called with needs_from_owner alone: the read does not return this list.
  letterNeeds: { needs_from_owner: ['text'] },
  // orbit.switch_on.read
  sales: {
    asOf: 'instant', senderReady: 'flag', page: 'text', counts: { sends: 'count' },
    logs: [{ name: 'text', coveredFrom: maybe('instant'), coveredTo: maybe('instant'), sends: 'count', untimed: 'count', reading: { reports: [{ kind: 'text', reason: 'text', rows: ['count'] }] } }],
    notes: maybe({ summary: maybe('text'), needs: ['text'] }),
    people: [{
      key: 'text', email: 'text', name: maybe('text'), company: maybe('text'), standing: oneOf('contacted', 'unknown', 'not_in_log'), blocked: maybe('text'), replies: ['instant'],
      planned: [{ kind: oneOf('proposal', 'draft', 'scheduled'), id: 'text', step: 'text', sendAt: maybe('instant'), subject: 'text', reason: maybe('text'), needsReview: maybe('text') }],
      actual: [{ source: oneOf('log', 'mailbox', 'by_hand', 'orbit'), id: 'text', at: maybe('instant'), dayOnly: 'flag', subject: maybe('text') }],
    }],
  },
};

const plain = {
  text: value => typeof value === 'string',
  flag: value => typeof value === 'boolean',
  count: value => Number.isSafeInteger(value) && value >= 0,
  time: value => Number.isFinite(value) && Math.abs(value) <= 8.64e15,
  instant: value => typeof value === 'string' && Number.isFinite(Date.parse(value)),
};

function check(value, shape, path, file) {
  const wrong = () => { throw new Refused(`File ${file}: ${path || 'the answer'} is missing or not what this tool returns. Save the whole answer again. If it still fails, the tool has changed and this command must follow it.`); };
  if (typeof shape === 'string') return plain[shape](value) || wrong();
  if (shape instanceof Set) return shape.has(value) || wrong();
  if (Array.isArray(shape)) return Array.isArray(value) ? value.forEach((item, index) => check(item, shape[0], `${path}[${index}]`, file)) : wrong();
  if (Object.hasOwn(shape, 'maybe')) return value === null || check(value, shape.maybe, path, file);
  if (!value || typeof value !== 'object' || Array.isArray(value)) wrong();
  for (const [name, part] of Object.entries(shape)) check(value[name], part, path ? `${path}.${name}` : name, file);
}

function kindOf(value) {
  if (Array.isArray(value.turns)) return 'totals' in value || 'next_page' in value ? 'support' : 'evidence';
  if (Array.isArray(value.conversations)) return 'customers';
  if (Array.isArray(value.proposals) && 'customer_flows_not_compared' in value) return 'letters';
  if (Array.isArray(value.needs_from_owner)) return 'letterNeeds';
  if (Array.isArray(value.people) && 'senderReady' in value) return 'sales';
}

/** A conversation or message can be named by a number too long for JavaScript. It keeps its digits. */
const exact = (key, value, context) => ['thread', 'turn'].includes(key) && Number.isInteger(value) && !Number.isSafeInteger(value) ? context.source : value;

/** Each text is one saved answer, as the tool gave it or inside its MCP result, or an evidence file. */
export function readAnswers(texts) {
  const found = { support: [], customers: [], letters: [], letterNeeds: [], sales: [], evidence: [] };
  texts.forEach((text, index) => {
    const file = index + 1;
    let value;
    // The parser's own message quotes the file.
    try { value = JSON.parse(text.replace(/^\ufeff/, ''), exact); } catch { throw new Refused(`File ${file} is not JSON.`); }
    value = value?.result?.structuredContent ?? value?.structuredContent ?? value;
    const kind = value && typeof value === 'object' ? kindOf(value) : undefined;
    if (!kind) throw new Refused(`File ${file} is not an answer this page uses. README.md lists what to save.`);
    if (kind === 'evidence') { found.evidence.push(readEvidence(value, file, Refused)); return; }
    check(value, shapes[kind], '', file);
    if (kind === 'support') value.turns.forEach((turn, at) => {
      if (value.view !== 'not_looked') check(turn.actual, shapes.actual, `turns[${at}].actual`, file);
    });
    if (kind === 'customers') value.conversations.forEach((row, at) => {
      if (!('requester' in row)) throw new Refused(`File ${file}: conversations[${at}] does not say who wrote. Leave this file out, or ask again with happytohelp.people.read.`);
      check(row.requester, shapes.requester, `conversations[${at}].requester`, file);
    });
    found[kind].push(value);
  });
  if (!['support', 'letters', 'sales', 'evidence'].some(kind => found[kind].length)) throw new Refused('Give the saved switch-on read of at least one tool, or your evidence file.');
  return { evidence: joinEvidence(found.evidence, Refused), support: support(found.support, found.customers), letters: letters(found.letters, found.letterNeeds), sales: sales(found.sales) };
}

function support(pages, lists) {
  if (!pages.length) {
    if (lists.length) throw new Refused('The HappyToHelp customer list needs the HappyToHelp switch-on read beside it.');
    return null;
  }
  if (new Set(pages.map(page => page.days)).size > 1) throw new Refused('The HappyToHelp answers cover different numbers of days. Read every page with the same days.');
  // Pages of several views repeat a message. Keep what was recorded last, so it counts once.
  const turns = new Map(), recorded = turn => turn.manager?.recorded_at ?? -1;
  for (const turn of pages.flatMap(page => page.turns)) {
    const before = turns.get(turn.message_id);
    if (!before || recorded(turn) > recorded(before) || (recorded(turn) === recorded(before) && !before.actual)) turns.set(turn.message_id, turn);
  }
  const latest = pages.reduce((best, page) => page.totals.looked_at > best.totals.looked_at || (page.totals.looked_at === best.totals.looked_at && page.totals.turns > best.totals.turns) ? page : best);
  const names = Object.keys(shapes.support.totals);
  const requesters = new Map(lists.flatMap(list => list.conversations).map(row => [row.id, row.requester]));
  return {
    days: latest.days, totals: latest.totals, needs: latest.needs, turns: [...turns.values()], requesters,
    moved: pages.some(page => names.some(name => page.totals[name] !== latest.totals[name])),
  };
}

function letters(answers, needs) {
  if (!answers.length) {
    if (needs.length) throw new Refused('The list of what Mango needs belongs beside the Mango switch-on read.');
    return null;
  }
  const newest = answers.reduce((best, answer) => Date.parse(answer.as_of) > Date.parse(best.as_of) ? answer : best);
  return { ...newest, needs: needs.length ? [...new Set(needs.flatMap(answer => answer.needs_from_owner))] : null };
}

/** Orbit answers for the whole plan and for named people. The newest answer that holds a person is the one that counts. */
function sales(answers) {
  if (!answers.length) return null;
  const oldestFirst = [...answers].sort((a, b) => Date.parse(a.asOf) - Date.parse(b.asOf)), newest = oldestFirst.at(-1);
  const people = new Map(oldestFirst.flatMap(answer => answer.people).map(person => [person.key, person]));
  // Only a question about named people returns somebody with nothing planned.
  const wholePlan = answers.some(answer => answer.people.every(person => person.planned.length));
  return { ...newest, people: [...people.values()], sends: Math.max(...answers.map(answer => answer.counts.sends)), wholePlan };
}
