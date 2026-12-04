const reviewPath = '/agents/api/reviews';
const maxPages = 100;

/** Read the complete review list under the same native session on every page. */
export async function reviewPages(c) {
 const reviews = [], seen = new Set();
 let path = reviewPath, after = Infinity;
 for (let page = 0; page < maxPages; page++) {
  const response = await c.personRequest(path);
  if (!response.ok) {
   await response.body?.cancel();
   throw new Error(`Reviews API: HTTP ${response.status}`);
  }
  const body = await response.json().catch(() => null);
  if (!Array.isArray(body?.reviews)) throw new Error('Reviews API must return reviews');
  for (const review of body.reviews) {
   if (typeof review?.id !== 'string' || seen.has(review.id)) throw new Error('Reviews API must return unique review IDs');
   seen.add(review.id);
   reviews.push(review);
  }
  const link = response.headers.get('link');
  if (link === null) return reviews;
  // Only use the review endpoint's relative Link form, keeping the session on this origin.
  const next = /^<\/agents\/api\/reviews\?after=([1-9]\d*)>;\s*rel="next"$/.exec(link);
  if (!next) throw new Error('Reviews API must advertise a valid next page');
  const cursor = Number(next[1]);
  if (!Number.isSafeInteger(cursor) || cursor >= after) throw new Error('Review cursor must move toward older rows');
  after = cursor;
  path = `${reviewPath}?after=${cursor}`;
 }
 throw new Error(`Review pagination exceeded ${maxPages} pages`);
}
