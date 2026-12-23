import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOperatorAuth, createSignInHandler, OWNER_KEY_SIGNIN_PATH } from '../../index.mjs';
import { runtime } from '../../identity/oidc/tests/fake-runtime.mjs';
import { linkMessage } from '../../identity/email-link/message.mjs';

test('sign-in serves the installation mark, colour and wording beside its name and refuses unsafe mark paths and wording', async t => {
  const branding = { productName: 'Harbour <Teams> & Co', mark: '/brand/mark.svg' };
  const marked = await runtime(t, { providers: [], fakes: [], core: { branding } });
  const response = await marked.call('/signin');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<img[^>]*src="\/brand\/mark\.svg"[^>]*alt="Harbour &lt;Teams&gt; &amp; Co"[^>]*width="32"[^>]*height="32"[^>]*decoding="async"/);
  assert.match(html, /<span data-rer-name>Harbour &lt;Teams&gt; &amp; Co<\/span>/);
  assert.match(response.headers.get('content-security-policy'), /(?:^|;) img-src 'self'(?:;|$)/);

  const logoUrl = 'https://assets.example.com/logo.svg?variant=light&size=32';
  const withLogo = await runtime(t, { providers: [], fakes: [], core: { branding: { ...branding, logoUrl, theme: '/rer-theme.css' } } });
  const logo = await withLogo.call('/signin');
  assert.equal(logo.status, 200);
  assert.match(await logo.text(), /src="https:\/\/assets\.example\.com\/logo\.svg\?variant=light&amp;size=32"[^>]*referrerpolicy="no-referrer"/);
  assert.match(logo.headers.get('content-security-policy'), /img-src 'self' https:\/\/assets\.example\.com(?:;|$)/);

  const config = { origin: 'https://app.example', OWNER_EMAIL: 'owner@example.com', SESSION_SECRET: 'test-only-branding-session-secret' };
  const create = mark => createOperatorAuth({ db: {}, clientIp: () => '192.0.2.1', config: { ...config, branding: { ...branding, mark } } });
  const auth = create(branding.mark);
  const render = async options => (await createSignInHandler(auth, options)(new Request(config.origin + '/signin'))).text();
  const keyLink = 'href="' + OWNER_KEY_SIGNIN_PATH + '"';
  assert.ok((await render()).includes(keyLink));
  assert.ok(!(await render({ showOwnerKeyLink: false })).includes(keyLink));
  assert.ok((await render()).includes(keyLink));
  const presentation = auth.presentation;
  assert.equal(presentation.mark, branding.mark);
  assert.ok(Object.isFrozen(presentation));
  for (const mark of [null, 1, '', 'https://other.example/mark.svg', 'javascript:alert(1)', '//other.example/mark.svg', '/\\other.example/mark.svg', '/brand/"mark.svg', "/brand/'mark.svg", '/brand/<mark>.svg', '/brand/mark\n.svg', '/brand/mark.svg\n', '/brand/%2fmark.svg', '/brand/../mark.svg', '/brand/' + 'a'.repeat(2048)]) {
    assert.throws(() => create(mark), { code: 'invalid_configuration', status: 503 });
  }
  const plain = await runtime(t, { providers: [], fakes: [], core: { branding: { productName: branding.productName } } });
  const unmarked = await plain.call('/signin');
  assert.equal(unmarked.status, 200);
  assert.doesNotMatch(await unmarked.text(), /<img/);
  assert.equal(Object.hasOwn(create(undefined).presentation, 'mark'), false);

  // Setup's colour and the installation's wording reach sign-in and mail over the theme.
  const wording = { signIn: 'Harbour staff & clients sign in here.', mail: 'Harbour Teams, Pier 4', lobby: 'Read by the Lobby only.' };
  const branded = await runtime(t, { providers: [], fakes: [], core: { branding: { productName: 'Harbour', accentColor: '#c2410c', theme: '/rer-theme.css', wording } } });
  const signIn = await (await branded.call('/signin')).text();
  assert.match(signIn, /<p data-rer-wording="signIn">Harbour staff &amp; clients sign in here\.<\/p>/);
  assert.match(signIn, /\.rer-themed button,\.rer-themed \.action\{[^}]*background:#c2410c;color:#ffffff\}/);
  const themeOnly = await runtime(t, { providers: [], fakes: [], core: { branding: { productName: 'Harbour', theme: '/rer-theme.css' } } });
  assert.match(await (await themeOnly.call('/signin')).text(), /background:var\(--rer-accent,#334155\)/);
  const presented = create(undefined);
  const chosen = createOperatorAuth({ db: {}, clientIp: () => '192.0.2.1', config: { ...config, branding: { productName: 'Harbour', accentColor: '#c2410c', wording } } }).presentation;
  assert.deepEqual({ ...chosen.wording }, { signIn: wording.signIn, mail: wording.mail });
  assert.equal(Object.hasOwn(presented, 'wording'), false);
  const message = linkMessage({ branding: chosen, linkSeconds: 900, invitationSeconds: 604800 }, { kind: 'magic' }, 'https://app.example/auth/confirm#t');
  assert.ok(message.text.endsWith('\n\nHarbour Teams, Pier 4'));
  assert.match(message.html, /<p>Harbour Teams, Pier 4<\/p><\/main>/);
  // An invitation says who invites and for which company, and says less where that is unknown or cannot be shown safely.
  const ada = { displayName: 'Ada <Owner>', email: 'ada@example.com' };
  const mail = (token, company) => linkMessage({ branding: chosen, linkSeconds: 900, invitationSeconds: 604800 }, token, 'https://app.example/auth/confirm#t', company);
  const invited = mail({ kind: 'invite', inviter: { ...ada, displayName: 'Ada Owner' } }, 'Cedar & <Works>');
  assert.equal(invited.subject, 'Ada Owner invites you to Harbour at Cedar & <Works>');
  assert.ok(invited.text.startsWith('Ada Owner (ada@example.com) invites you to Harbour at Cedar & <Works>.\n\n'));
  assert.ok(invited.html.includes('<p>Ada Owner (ada@example.com) invites you to Harbour at Cedar &amp; &lt;Works&gt;.</p>') && !invited.html.includes('<Works>'));
  for (const [token, company, subject] of [
    [{ kind: 'invite' }, 'Cedar Works', 'Cedar Works invites you to Harbour'], [{ kind: 'invite' }, undefined, "You're invited to Harbour"],
    [{ kind: 'invite' }, 'HARBOUR', "You're invited to Harbour"], [{ kind: 'invite' }, 'Cedar\r\nBcc: x', "You're invited to Harbour"], [{ kind: 'invite' }, 'Cedar\u202eskroW', "You're invited to Harbour"],
    ...[ada.displayName, 'support@bank.example', 'bank.example', 'Ada\nOwner', ''].map(displayName => [{ kind: 'invite', inviter: { ...ada, displayName } }, 'Cedar Works', 'ada@example.com invites you to Harbour at Cedar Works']),
    [{ kind: 'magic' }, 'Cedar Works', 'Your sign-in link for Harbour at Cedar Works'], [{ kind: 'step_up' }, 'Cedar Works', "Confirm it's you in Harbour at Cedar Works"],
  ]) assert.equal(mail(token, company).subject, subject);
  for (const bad of ['line', [], { signIn: '' }, { mail: 'two\nlines' }, { signIn: 'x'.repeat(281) }, { mail: 7 }]) {
    assert.throws(() => createOperatorAuth({ db: {}, clientIp: () => '192.0.2.1', config: { ...config, branding: { productName: 'Harbour', wording: bad } } }), { code: 'invalid_configuration', status: 503 });
  }
});
