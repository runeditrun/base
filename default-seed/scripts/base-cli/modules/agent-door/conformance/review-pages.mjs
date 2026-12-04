import { isDeepStrictEqual } from 'node:util';

const reviewPath = '/agents/api/reviews';
const maxPages = 100;

async function readPage(c, path, after) {
 const response = await c.personRequest(path);
 if (!response.ok) {
  await response.body?.cancel();
  throw new Error(`Reviews API: HTTP ${response.status}`);
 }
 const body = await response.json().catch(() => null);
 if (!Array.isArray(body?.reviews)) throw new Error('Reviews API must return reviews');
 if (body.reviews.length > 200) throw new Error('Reviews API must return at most 200 reviews per page');
 const link = response.headers.get('link');
 if (link === null) return { reviews: body.reviews, next: null };
 // Only send the session to the relative review endpoint and a strictly older cursor.
 const match = /^<\/agents\/api\/reviews\?after=([1-9]\d*)>;\s*rel="next"$/.exec(link);
 if (!match) throw new Error('Reviews API must advertise a valid next page');
 const next = Number(match[1]);
 if (!Number.isSafeInteger(next) || next >= after) throw new Error('Review cursor must move toward older rows');
 return { reviews: body.reviews, next };
}

async function verifyContinuation(c, path, after, result, page) {
 const unsigned = await c.request(path);
 const body = await unsigned.json().catch(() => null);
 const refused = unsigned.status === 401 && !Array.isArray(body)
  && (body?.reviews === undefined || isDeepStrictEqual(body.reviews, []));
 const suffix = page === 1 ? '' : `.${page}`;
 c.add(`BASE-AGENT-009.4.review-page-session${suffix}`, refused, 'An unsigned continuation must return 401 without review rows.');
 const replay = await readPage(c, path, after);
 c.add(`BASE-AGENT-009.4.review-page-replay${suffix}`, isDeepStrictEqual(result, replay), 'Replaying a review cursor must return the same visible rows in order and the same continuation.');
}

/** Read all visible reviews. The audit also probes each continuation on stable data. */
export async function reviewPages(c, { verify = false } = {}) {
 const reviews = [], seen = new Set();
 let path = reviewPath, after = Infinity;
 for (let page = 0; page < maxPages; page++) {
  const result = await readPage(c, path, after);
  if (verify && page > 0) await verifyContinuation(c, path, after, result, page);
  for (const review of result.reviews) {
   if (typeof review?.id !== 'string' || seen.has(review.id)) throw new Error('Reviews API must return unique review IDs');
   seen.add(review.id);
   reviews.push(review);
  }
  if (result.next === null) return reviews;
  after = result.next;
  path = `${reviewPath}?after=${after}`;
 }
 throw new Error(`Review pagination exceeded ${maxPages} pages`);
}
