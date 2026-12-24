// Test-only fixture transport and trusted-verifier probes. Never exported from
// the module or deployed by an application.
import { createOperatorAuth, createAuthHandler, AuthError, defaultRolePolicy } from '../index.mjs';
import { createMailSender } from '../../mail/index.mjs';
import { businessOpenProof } from '../../owner-claim/business-open.mjs';
export default {
  async fetch(envelope, env, ctx) {
    const { url, ...init } = await envelope.json();
    const request = new Request(url, init);
    const config = JSON.parse(env.TEST_CONFIG);
    const options = JSON.parse(env.TEST_OPTIONS);
    const capture = message => env.DB.prepare('INSERT INTO test_mail(message) VALUES(?)').bind(JSON.stringify(message)).run();
    const mailSender = options.noMail ? undefined : { async send(message) {
      if (options.mailThrows) throw new Error('fixture provider rejected secret');
      await capture(message);
      return { provider: options.mailProofDeployment?.MAIL_PROVIDER ?? 'fixture', status: options.mailStatus ?? 'accepted', providerMessageId: 'fixture' };
    } };
    let mailProofSender;
    if (options.mailProofDeployment?.MAIL_PROVIDER === 'cloudflare') {
      mailProofSender = createMailSender({ provider: 'cloudflare', mode: 'production' }, { EMAIL: { async send(message) {
        await capture(message);
        return { messageId: 'fixture' };
      } } });
    } else if (options.mailProofDeployment?.MAIL_PROVIDER === 'rer') {
      const relayUrl = options.mailProofDeployment.MAIL_RELAY_URL;
      mailProofSender = createMailSender({ provider: 'rer', mode: 'production', relayUrl, apiKey: 'synthetic-relay-test-key' }, { async fetch(url, { body }) {
        if (String(url) !== relayUrl) throw new Error('Unexpected relay address');
        const { meta } = await capture(JSON.parse(body));
        return meta.last_row_id === 1 ? Response.json({ messageId: '<fixture-relay@relay.example.test>' }, { status: 202 }) : new Response(null, { status: 403 });
      } });
    }
    // A sign-in mail goes out after the answer. These tests read the mailbox next, so the fixture lets it arrive first.
    const sending = [];
    const waitUntil = promise => { sending.push(promise); ctx.waitUntil(promise); };
    const auth = createOperatorAuth({ db: env.DB, config, mailSender, waitUntil,
      mailProofDeployment: options.mailProofDeployment,
      ...(options.businessOpen ? { businessOpenProof: businessOpenProof({ db: env.DB, ...options.businessOpen,
        // Stands for the agent door: one request waits for the claimed owner, and one cannot be read.
        ...(options.requests ? { async approvalWaits({ approval, person }) {
          if (approval === options.requests.unreadable) throw new Error('fixture door is down');
          return approval === options.requests.waiting && person === await env.DB.prepare('SELECT claim_id FROM oa_bootstrap').first('claim_id');
        } } : {}) }) } : {}),
      mailProofSender,
      clock: options.now === undefined ? undefined : () => options.now,
      clientIp: (request) => request.headers.get('X-Test-IP'),
      rolePolicy: options.denyInvites ? (input) => input.action !== 'operators:invite' && defaultRolePolicy(input) : undefined,
    });
    try {
      const path = new URL(request.url).pathname;
      if (path === '/test/credentials') return Response.json(await auth.mintCredential(request, await request.json()), { status: 201 });
      if (path === '/test/credential-use') return new Response(null, { status: await auth.authenticateCredential(request) ? 200 : 401 });
      if (path === '/test/proves-person') return Response.json(await auth.provesPerson(request));
      if (path === '/test/proven') return Response.json(await auth.provenWhereMailReaches(request));
      if (path === '/test/external') {
        const input = await request.json();
        const result = await auth.admitVerifiedIdentity(request, input.identity, { returnTo: input.returnTo });
        return Response.json({ operator: result.operator, session: result.session }, { headers: { 'Set-Cookie': result.cookie } });
      }
      if (path === '/test/password') {
        const input = await request.json();
        const result = await auth.admitVerifiedPassword(request, input.operatorId);
        return Response.json({ operator: result.operator, session: result.session }, { headers: { 'Set-Cookie': result.cookie } });
      }
      if (path.startsWith('/private/')) {
        const session = await auth.getSession(request);
        if (!session) return Response.json({ error: 'unauthenticated' }, { status: 401 });
        return path === '/private/known' ? Response.json({ private: true }) : new Response('Not found', { status: 404 });
      }
      const response = await createAuthHandler(auth)(request) ?? new Response('Not found', { status: 404 });
      if (path === '/auth/magic-link') await Promise.all(sending);
      return response;
    } catch (error) {
      if (error instanceof AuthError) return Response.json({ error: error.code }, { status: error.status });
      throw error;
    }
  },
};
