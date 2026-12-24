// The shared sign-in page accepts `login_hint` to prefill the email field, so a
// claimed owner sent here by an Open app or Lobby link need not type it again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime, presets } from '../../identity/oidc/tests/fake-runtime.mjs';

const field = html => html.match(/<input id="signin-email"[^>]*>/)?.[0] ?? '';

test('sign-in prefills the email field from login_hint and never submits it', async t => {
  const r = await runtime(t, presets());
  const page = async hint => {
    const response = await r.call(`/signin?returnTo=/app/queue${hint === undefined ? '' : `&login_hint=${encodeURIComponent(hint)}`}`);
    assert.equal(response.status, 200);
    return response.text();
  };
  const empty = await page();
  assert.match(field(empty), /id="signin-email" name="email" type="email"/);
  assert.doesNotMatch(field(empty), /value=/);

  const hinted = await page('Owner@Example.COM');
  assert.match(field(hinted), /value="owner@example\.com"/);
  assert.match(hinted, /<form method="post" action="\/auth\/magic-link">/, 'the visitor still submits the form themself');
  assert.doesNotMatch(hinted, /<script|autofocus|onload|http-equiv="refresh"/i);

  for (const bad of ['not an email', 'a@b', '"><script>alert(1)</script>@x.example', 'x'.repeat(300) + '@example.com', '']) {
    const html = await page(bad);
    assert.doesNotMatch(field(html), /value=/, `ignored: ${bad.slice(0, 20)}`);
    assert.doesNotMatch(html, /<script/i);
  }

  // A form this app refuses comes back here, and the page says why.
  const posted = async (path, origin) => {
    const sent = await r.call(path, { method: 'POST', form: true, headers: origin ? { Origin: origin } : {}, input: { action: 'credentials:mint', email: 'owner@example.com' } });
    assert.equal(sent.status, 303);
    return { to: sent.headers.get('location'), html: await (await r.call(sent.headers.get('location'))).text() };
  };
  for (const origin of ['null', 'https://evil.example']) for (const path of ['/auth/step-up', '/auth/magic-link']) {
    const refused = await posted(path, origin);
    assert.equal(refused.to, '/signin?notice=invalid_origin');
    assert.match(refused.html, /role="alert">Your browser did not say which page that came from, so nothing was sent\./);
  }
  assert.match((await posted('/auth/step-up')).html, /role="alert">You are no longer signed in/);
});
