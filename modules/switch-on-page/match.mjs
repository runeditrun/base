// When two messages are near each other, and which address somebody has. Nothing else here joins two people.

/** Mango's own rule for two messages to one person, used here for all of them. */
export const near = 86_400_000;
export const address = value => value.trim().toLowerCase();

/** Every different address written in a text such as "Dana Reed <dana@example.com>". */
export function addresses(text) {
  const found = typeof text === 'string' ? text.match(/[^\s<>()[\]:;,"@]+@[^\s<>()[\]:;,"@]+/g) ?? [] : [];
  return [...new Set(found.map(value => address(value.replace(/^'+|['.]+$/g, ''))))];
}

/** The least and the most time there can be between two moments. A day alone is a span, not a moment. */
function distance(a, b) {
  return { least: Math.max(a.at - b.until, b.at - a.until, 0), most: Math.max(a.until - b.at, b.until - a.at) };
}

/** 'yes', 'maybe' or 'no': do two moments fall within a day of each other? */
export function close(a, b) {
  if (a.at === null || b.at === null) return 'no';
  const { least, most } = distance(a, b), exact = a.at === a.until && b.at === b.until;
  return (exact ? most < near : most <= near) ? 'yes' : least < near ? 'maybe' : 'no';
}

const plain = text => text?.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() || null;
/** Two messages that do not name each other, yet may be one: near in time, with the same words, sender or minute. */
export function alike(a, b) {
  if (a.at !== null && b.at !== null && close(a, b) === 'no') return false;
  if (a.email && a.email === b.email) return true;
  const [one, other] = [plain(a.customer), plain(b.customer)];
  // A mail copy often carries a signature or a quote around the same words.
  if (one && other) return one === other || (Math.min(one.length, other.length) >= 20 && (one.includes(other) || other.includes(one)));
  return a.at !== null && a.at === a.until && b.at === b.until && Math.abs(a.at - b.at) < 60_000;
}
