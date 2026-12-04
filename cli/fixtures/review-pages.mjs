import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const reviews = '/agents/api/reviews';
const path = cursor => `${reviews}?after=${cursor}`;
const page = (ids, next) => Response.json({ reviews: ids.map(id => ({ id })) }, {
 headers: next === undefined ? {} : { Link: `<${path(next)}>; rel="next"` },
});
const rejectRequest = async () => { throw new Error('synthetic request failure'); };

async function checkContinuationProof(reviewPages) {
 const older = path(2);
 const rows = Array.from({ length: 200 }, (_, i) => ({ id: `older-${i}`, state: 'open' }));
 const denied = () => Response.json({ code: 'unauthenticated' }, { status: 401 });
 async function run({ unsigned = denied, replay = () => Response.json({ reviews: rows }) } = {}) {
  const signedPaths = [], unsignedPaths = [], failed = [];
  let readOlder = false;
  const result = await reviewPages({
   personRequest(requestPath) {
    signedPaths.push(requestPath);
    if (requestPath === reviews) return page(['newest'], 201);
    if (requestPath === path(201)) return page([], 2);
    assert.equal(requestPath, older);
    if (readOlder) return replay();
    readOlder = true;
    return Response.json({ reviews: rows });
   },
   request(requestPath) {
    unsignedPaths.push(requestPath);
    return requestPath === older ? unsigned() : denied();
   },
   add(id, ok, detail) {
    assert.doesNotMatch(detail, /fixture-private-value/);
    if (!ok) failed.push(id);
   },
  }, { verify: true });
  assert.deepEqual(signedPaths, [reviews, path(201), path(201), older, older]);
  assert.deepEqual(unsignedPaths, [path(201), older]);
  assert.deepEqual(result, [{ id: 'newest' }, ...rows]);
  return failed;
 }
 assert.deepEqual(await run(), []);
 assert.deepEqual(await run({ unsigned: () => new Response(null, { status: 401 }) }), []);
 assert.deepEqual(await run({
  unsigned: () => new Response(' { "code": "unau\\u0074henticated" }\n', { status: 401 }),
 }), []);
 const session = ['BASE-AGENT-009.4.review-page-session.2'];
 assert.deepEqual(await run({
  unsigned: () => new Response(new ReadableStream({
   start(controller) { controller.error(new Error('fixture-private-value')); },
  }), { status: 401 }),
 }), session, 'an unreadable body cannot prove refusal');
 assert.deepEqual(await run({ unsigned: () => Response.json({ reviews: rows }) }), session);
 assert.deepEqual(await run({ unsigned: () => Response.json({ reviews: rows }, { status: 401 }) }), session);
 assert.deepEqual(await run({ unsigned: () => Response.json({ code: 'unauthenticated' }) }), session);
 for (const [label, body] of [
  ['malformed JSON', '{"code":"unauthenticated","extra":"fixture-private-value"'],
  ['plain text', 'fixture-private-value'],
  ['whitespace', ' \n'],
  ['BOM only', '\uFEFF'],
  ['null', 'null'],
  ['string', '"unauthenticated"'],
  ['array', '[{"code":"unauthenticated"}]'],
  ['empty object', '{}'],
  ['empty review list', '{"reviews":[]}'],
  ['unknown code', '{"code":"forbidden"}'],
  ['extra field', '{"code":"unauthenticated","extra":{"value":"fixture-private-value"}}'],
  ['duplicate key', '{"code":"fixture-private-value","code":"unauthenticated"}'],
 ]) {
  assert.deepEqual(await run({ unsigned: () => new Response(body, { status: 401 }) }), session, label);
 }
 const unstable = ['BASE-AGENT-009.4.review-page-replay.2'];
 assert.deepEqual(await run({ replay: () => Response.json({ reviews: rows.with(0, { ...rows[0], state: 'flagged' }) }) }), unstable);
 assert.deepEqual(await run({ replay: () => Response.json({ reviews: rows.toReversed() }) }), unstable);
 assert.deepEqual(await run({ replay: () => Response.json({ reviews: rows }, { headers: { Link: `<${path(1)}>; rel="next"` } }) }), unstable);
 await assert.rejects(run({ unsigned: rejectRequest }), { message: 'Unsigned review continuation request failed' });
 await assert.rejects(run({ replay: rejectRequest }), { message: 'Signed review page request failed' });
}

export async function checkExportedReviewPages(root) {
 const entry = join(root, 'scripts/base-cli/modules/agent-door/conformance/review-pages.mjs');
 const { reviewPages } = await import(pathToFileURL(entry));
 const read = async pages => {
  const paths = [];
  const rows = await reviewPages({ personRequest(requestPath) {
   paths.push(requestPath);
   return pages[paths.length - 1];
  } });
  return { paths, ids: rows.map(row => row.id) };
 };
 assert.deepEqual(await read([page(['single'])]), { paths: [reviews], ids: ['single'] });
 assert.deepEqual(await read([page(['newest'], 201), page([], 1), page(['oldest'])]), {
  paths: [reviews, path(201), path(1)], ids: ['newest', 'oldest'],
 });

 await checkContinuationProof(reviewPages);
 await assert.rejects(reviewPages({ personRequest: rejectRequest }), { message: 'Signed review page request failed' });
 const unsuccessful = new Response('synthetic unsuccessful response', { status: 503 });
 await assert.rejects(read([unsuccessful]), { message: 'Reviews API returned an unsuccessful response' });
 let cancelled = false;
 const failedCleanup = new Response(new ReadableStream({
  async cancel() {
   cancelled = true;
   throw new Error('synthetic cleanup failure');
  },
 }), { status: 503 });
 await assert.rejects(read([failedCleanup]), { message: 'Reviews API response body cleanup failed' });
 assert.equal(cancelled, true);
 const failedRead = new Response(new ReadableStream({
  start(controller) { controller.error(new Error('synthetic read failure')); },
 }));
 await assert.rejects(read([failedRead]), { message: 'Reviews API response body could not be read as JSON' });

 const oversized = Array.from({ length: 201 }, (_, i) => `row-${i}`);
 await assert.rejects(read([page(oversized)]), /at most 200 reviews/);
 await assert.rejects(read([page([], 201), page(oversized)]), /at most 200 reviews/);

 const stalled = [page([], 201), page([], 201)];
 await assert.rejects(read(stalled), /Review cursor must move toward older rows/);
 await assert.rejects(read([page(['same'], 1), page(['same'])]), /unique review IDs/);
 await assert.rejects(read([Response.json({ reviews: [] }, {
  headers: { Link: '<https://other.example.test/agents/api/reviews?after=1>; rel="next"' },
 })]), /valid next page/);

 let requests = 0;
 await assert.rejects(reviewPages({ personRequest(requestPath) {
  assert.equal(requestPath, requests === 0 ? reviews : path(102 - requests));
  return page([], 101 - requests++);
 } }), /Review pagination exceeded 100 pages/);
 assert.equal(requests, 100);
}

// After building default-seed, run the four public verifier journeys with
// node --experimental-test-module-mocks cli/fixtures/review-pages.mjs
if (process.argv[1] === import.meta.filename) {
 const { checkReviewConformance } = await import('./review-conformance.mjs');
 await checkReviewConformance(new URL('../../default-seed/', import.meta.url));
}
