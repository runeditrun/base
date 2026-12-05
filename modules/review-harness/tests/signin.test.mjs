import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { signIn } from '../index.mjs';

const origin = 'http://127.0.0.1:12345';

test('opens a seed-provided URL or completes the seed browser callback', async () => {
  const visits = [];
  const page = { goto: async url => { visits.push(url); } };
  await signIn(page, { origin, open: '/auth/oneclick' });
  await signIn(page, { origin, open: async () => new URL('/auth/oneclick?persona=reviewer', origin) });
  await signIn(page, { origin, open: async (page, signal) => {
    signal.throwIfAborted();
    await page.goto(origin + '/app');
  } });
  assert.deepEqual(visits, [origin + '/auth/oneclick', origin + '/auth/oneclick?persona=reviewer', origin + '/app']);
});

test('refuses foreign or credential-bearing URLs and omits private callback errors', async () => {
  let navigated = false;
  const page = { goto: async () => { navigated = true; } };
  for (const open of ['https://foreign.test/?token=private-test-link', 'http://user:password@127.0.0.1:12345/auth/oneclick', async () => { throw new Error('private-test-link'); }]) {
    await assert.rejects(signIn(page, { origin, open }), error => /Sign-in failed/.test(error.message) && !error.message.includes('private-test-link') && !error.message.includes('password'));
  }
  assert.equal(navigated, false);
});

test('sign-in cancellation skips an unopened callback and ignores late URLs after abort or timeout', async () => {
  const visits = [];
  const page = { goto: async url => { visits.push(url); } };
  let started = false;
  await assert.rejects(signIn(page, { origin, signal: AbortSignal.abort(), open: () => { started = true; } }), /Sign-in failed/);
  assert.equal(started, false);

  const controller = new AbortController();
  for (const [reason, options] of [
    ['caller abort', { signal: controller.signal }],
    ['timeout', { timeoutMs: 30 }],
  ]) {
    const pending = Promise.withResolvers();
    let hookSignal;
    const signingIn = signIn(page, { origin, ...options, open: (_, signal) => {
      hookSignal = signal;
      return pending.promise;
    } });
    if (options.signal) {
      await delay(0);
      controller.abort();
    }
    await assert.rejects(signingIn, /Sign-in failed/, reason);
    assert.equal(hookSignal?.aborted, true, reason);
    pending.resolve('/auth/oneclick');
    await delay(0);
    assert.deepEqual(visits, [], reason);
  }
});
