import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const reviews = '/agents/api/reviews';
const path = cursor => `${reviews}?after=${cursor}`;
const page = (ids, next) => Response.json({ reviews: ids.map(id => ({ id })) }, {
 headers: next === undefined ? {} : { Link: `<${path(next)}>; rel="next"` },
});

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
