import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';

// Give the local reference installation a synthetic paginated HTTP response.
// The native door still supplies the person's visible rows and refusal.
function reviewFixture(native, fault) {
 let previousCursor;
 return async (url, init) => {
  const target = new URL(url);
  if (target.pathname !== '/agents/api/reviews') return native(url, init);
  const after = target.searchParams.get('after');
  if (after && !new Headers(init?.headers).has('cookie')) {
   return fault === 'unsigned' ? Response.json({ reviews: [{ id: 'private-review' }] }) : native(url, init);
  }
  const response = await native(target.origin + target.pathname, init);
  if (!response.ok) return response;
  const { reviews } = await response.json();
  const replay = after !== null && after === previousCursor;
  previousCursor = after;
  if (after === null) return Response.json({ reviews: reviews.slice(0, 1) }, { headers: { Link: '</agents/api/reviews?after=401>; rel="next"' } });
  if (after === '401') return Response.json({ reviews: [] }, { headers: { Link: '</agents/api/reviews?after=201>; rel="next"' } });
  assert.equal(after, '201');
  const older = reviews.slice(1);
  if (fault === 'replay' && replay) older.push({ id: 'changed-on-replay' });
  if (fault === 'oversize') while (older.length < 201) older.push({ id: `padding-${older.length}` });
  // The earliest live review sits on the oldest page: drop it, or point it at another decision.
  const earliest = older.findLastIndex(review => !review.tombstone);
  if (fault === 'missing') older.splice(earliest, 1);
  if (fault === 'incorrect') older[earliest] = { ...older[earliest], decision_id: 'synthetic-other-decision' };
  return Response.json({ reviews: older });
 };
}

export async function checkReviewConformance(root) {
 const ownerModule = new URL('scripts/base-cli/cli/hosted-owner.mjs', root);
 const owner = await import(ownerModule);
 let fault;
 const edge = mock.module(ownerModule.href, { namedExports: { ...owner,
  hostedRequest: hosted => reviewFixture(owner.hostedRequest(hosted), fault),
 } });
 try {
  const { checkAgentDoor } = await import(new URL('scripts/base-cli/cli/agent-door.mjs', root));
  const run = () => checkAgentDoor(fileURLToPath(root), { report() {} });
  const valid = await run();
  assert.ok(valid.declared && valid.ok);
  for (const id of ['review-page-session', 'review-page-replay']) {
   assert.ok(valid.points.some(point => point.id === `BASE-AGENT-009.4.${id}` && point.ok));
  }
  console.log(`Valid pagination passed ${valid.points.length} public conformance points.`);
  for (const [mode, id, detail] of [
   ['unsigned', 'BASE-AGENT-009.4.review-page-session.2', /unsigned continuation/],
   ['replay', 'BASE-AGENT-009.4.review-page-replay.2', /Replaying a review cursor/],
   ['oversize', 'BASE-AGENT-009.phase7', /at most 200 reviews/],
   ['missing', /^BASE-AGENT-009\.4\.review\./, /missing from the review list/],
   ['incorrect', /^BASE-AGENT-009\.4\.review\./, /not linked to the completed call/],
  ]) {
   fault = mode;
   const named = point => typeof id === 'string' ? point.id === id : id.test(point.id);
   await assert.rejects(run, error => {
    const failed = error.agentDoor?.points.filter(point => !point.ok) ?? [];
    if (error.code !== 'agent_door_failed' || !failed.some(point => named(point) && detail.test(point.detail))) return false;
    // Each read's earliest live review changes as the journey erases rows, so a review fault can also
    // fail that review's pre-erasure evidence or relay projection. It fails no other point.
    const evidence = /^BASE-AGENT-009\.(4\.review\.|4\.erasure\.|relay\.decision\.)/;
    if (['missing', 'incorrect'].includes(mode)) assert.ok(failed.every(point => evidence.test(point.id)), JSON.stringify(failed.map(point => point.id)));
    console.log(`Rejected ${mode}: ${failed.map(point => `${point.id} (${point.detail})`).join(', ')}.`);
    return true;
   });
  }
 } finally { edge.restore(); }
}
