// Why nobody can say that nothing else reached a person. An unknown is never turned into a clear.
import { close, near } from './match.mjs';

const time = value => value === null ? null : Date.parse(value);

export const reasons = {
  answer: 'Nobody has said whether these customers were answered another way.',
  noted: 'Your agent could not tell whether these would have met something already sent.',
  twin: 'The same message may be in your agent’s notes and in one of the tools, and the two do not name each other.',
  who: 'Nothing given here says who wrote, so nobody can match them with other mail.',
  address: 'The customer left no address, so nobody can match them with Orbit.',
  asked: 'Orbit was not asked about these people.',
  noLog: 'No log of what your scripts sent is loaded in Orbit.',
  gap: 'The log in Orbit does not cover the day before and after.',
  untimed: 'A message has no time, so nobody can say what else was near it.',
  dayOnly: 'Only the day is known, not the time.',
  letter: 'A letter to a list went out, or would have, within a day. Nobody can say who was on it.',
  paged: 'These recorded replies were not in the pages this was made from.',
};

/** Is everything from `from` to `to` inside the loaded logs, without a gap between them? */
function covered(logs, from, to) {
  const spans = logs.filter(log => log.coveredFrom && log.coveredTo).map(log => [time(log.coveredFrom), time(log.coveredTo)]).sort((a, b) => a[0] - b[0]);
  let reached = from;
  for (const [start, end] of spans) if (start <= reached) reached = Math.max(reached, end);
  return spans.length > 0 && reached >= to;
}

function orbitGap(send, person, sales, ruledOut) {
  if (person.known !== 'yes') return person.known === 'not given' ? reasons.who : reasons.address;
  // Where the agent has ruled out what was already sent, only Orbit's own plan is left to meet.
  if (ruledOut) return person.sales || (sales.wholePlan && sales.sends <= sales.people.reduce((sum, one) => sum + one.planned.length, 0)) ? null : reasons.asked;
  if (!person.sales) return reasons.asked;
  if (!sales.logs.length) return reasons.noLog;
  const now = time(sales.asOf), at = Math.min(send.at ?? now, now);
  return covered(sales.logs, at - near, Math.min(at + near, now)) ? null : reasons.gap;
}

/** The first thing that stops anyone from saying that nothing else reached this person. */
export function gapFor(send, person, { sales, letters, strangers }) {
  const { note, row } = send, ruledOut = note?.collides === 'no';
  if (row?.tool?.manager && row.state === 'unknown') return reasons.answer;
  if (note?.collides === 'unknown') return reasons.noted;
  if (row?.twin && row.tool) return reasons.twin;
  const orbit = sales && orbitGap(send, person, sales, ruledOut);
  if (orbit) return orbit;
  const others = person.events.filter(event => event.part !== send.part && !event.held);
  if (others.some(event => event.at === null || send.at === null)) return reasons.untimed;
  // Somebody without an address may be this person, or anybody else.
  if (strangers.some(other => other.part !== send.part && other.person !== person && (person.known === 'yes' ? other.unnamed : person.known === 'not given') && close(send, other) !== 'no')) return reasons.who;
  const lists = letters.filter(letter => letter.would || !ruledOut);
  if (send.at === null) return note && lists.length ? reasons.untimed : null;
  return lists.some(letter => letter.at !== null && send.until > letter.at - near && send.at < letter.until + near) ? reasons.letter : null;
}
