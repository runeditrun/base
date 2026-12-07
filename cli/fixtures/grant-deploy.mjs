import assert from 'node:assert/strict';
import { renewalEdge } from './renewal-edge.mjs';

const once = names => names.map(name => ({ name, times: 1 }));
const steps = count => Array.from({ length: count }, (_, index) => `${String(index + 1).padStart(4, '0')}_step.sql`);

// Every exchange after the first comes only after the previous lease id was cleaned up, and no provider call was ever
// made with a credential that was revoked or past its expiry.
function leaseDiscipline(edge) {
 const { events, uses } = edge, exchanges = edge.exchanges();
 for (const [index, exchange] of exchanges.entries()) if (index > 0) {
  const before = events.slice(0, events.indexOf(exchange));
  assert.ok(before.some(event => event.kind === 'revoke' && event.lease === exchanges[index - 1].lease), `exchange ${exchange.number} waited for the previous lease's cleanup`);
 }
 assert.deepEqual(uses.filter(use => !use.live), [], 'no Cloudflare call used a revoked or expired credential');
}

// Six migrations of 403 statements each: the deploy kit imports them atomically two at a time, in three imports.
const batched = { migrations: 6, pad: 400 };

export async function grantDeployChecks(t) {
 // Three 5-second imports (15 s) against 12-second leases: one lease cannot carry the deploy.
 const edge = await renewalEdge(t, { leaseMs: 12_000, ingestMs: 5_000, ...batched });
 edge.plan.expire.add(1);
 const result = await edge.run();
 assert.equal(result.code, 0, result.stderr);
 assert.deepEqual(edge.runs(), once(steps(6)), 'each migration\'s work ran once');
 assert.deepEqual(edge.ledger(), steps(6).map(name => ({ name, state: 'applied' })));
 assert.deepEqual(await edge.hookCalls(), ['enter','build','return'], 'the custom hook and build each ran once');
 assert.equal(edge.uploads(), 1, 'the Worker was published once');
 assert.ok(edge.exchanges().length >= 2, 'the deploy needed more than one lease');
 assert.ok(edge.events.findIndex(event => event.kind === 'expiry') > 0);
 assert.ok(edge.events.indexOf(edge.exchanges()[1]) > edge.events.findIndex(event => event.kind === 'expiry'));
 leaseDiscipline(edge);
 assert.match(result.stderr, /Deploy paused at a safe point: 2 of 6 migrations confirmed, 2 by that run\. Continuing it under a fresh credential from grant grant-renewal\./);
 assert.doesNotMatch(result.stderr, /credential expired/);

 // The grant is stopped before the second exchange: exit 1, nothing more runs, and the same command later finishes it.
 const stopped = await renewalEdge(t, { leaseMs: 30_000, ...batched });
 stopped.plan.refuse.add(2);
 const refused = await stopped.run();
 assert.equal(refused.code, 1, refused.stderr);
 assert.match(refused.stderr, /The server said: This grant was stopped in Business\./);
 assert.match(refused.stderr, /The deploy stays paused at its safe point \(2 of 6 migrations confirmed\)\. Run the same command again to continue it\./);
 assert.equal(stopped.exchanges().length, 2, 'nothing is exchanged after a refusal');
 assert.deepEqual(stopped.runs(), once(steps(2)));
 assert.equal(stopped.uploads(), 0);
 stopped.plan.refuse.clear();
 const resumed = await stopped.run();
 assert.equal(resumed.code, 0, resumed.stderr);
 assert.deepEqual(stopped.runs(), once(steps(6)), 'the confirmed migrations did not run again');
 assert.equal(stopped.uploads(), 1);
 leaseDiscipline(stopped);

 // The same deploy behind a shell is an arbitrary command: it is stopped at the expiry itself and not run again.
 const shell = await renewalEdge(t, { leaseMs: 6_000, ingestMs: 4_000, ...batched });
 const wrapped = await shell.run({ command: ['sh', '-c', 'exec "$0" deploy --cwd "$1" --environment production', `${shell.root}/bin/rer`, shell.checkout] });
 assert.equal(wrapped.code, 143, wrapped.stderr);
 assert.match(wrapped.stderr, /Command stopped because the credential expired; run it again to resume\./);
 assert.equal(shell.exchanges().length, 1);
 assert.equal(shell.uploads(), 0);
 assert.deepEqual(shell.uses.filter(use => !use.live), []);
}
