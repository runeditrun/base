import { randomUUID } from 'node:crypto';
import { validateNetworkAdapter, NetworkAdapterError } from '../modules/agent-door/conformance/network-modules.mjs';
import { isolatedNetworkAdapter } from '../modules/agent-door/conformance/network-runtime.mjs';
import { verificationSecrets } from './agent-secrets.mjs';
import { RerError } from './errors.mjs';
import { createCapturedMail } from './agent-mail.mjs';
import { createFixtureControl } from './agent-fixtures.mjs';

const denied = () => new Response('Conformance has no network adapter for this external effect.', { status: 502 });

// Conformance is a disposable installation. Replace only the paid mail network
// edge; native invitation preparation, authorization and D1 commits still run.
// No request leaves this verifier and no stand-in credential reaches a provider.
export async function agentConformanceNetwork(request) {
 const url = new URL(request.url);
 if (request.method === 'POST' && url.origin === 'https://api.resend.com' && url.pathname === '/emails') {
  await request.arrayBuffer();
  return Response.json({ id: randomUUID() });
 }
 if (request.method === 'POST' && url.origin === 'https://api.sendgrid.com' && url.pathname === '/v3/mail/send') {
  await request.arrayBuffer();
  return new Response(null, { status: 202, headers: { 'x-message-id': randomUUID() } });
 }
 if (request.method === 'POST' && url.origin === 'https://api.cloudflare.com' && /^\/client\/v4\/accounts\/[^/]+\/email\/sending\/send$/.test(url.pathname)) {
  const body = await request.json();
  return Response.json({ success: true, errors: [], result: { message_id: randomUUID(), accepted: body.to, rejected: [] } });
 }
 return denied();
}

/** Extend the paid network edge for declared origins, without running seed
 * modules in this process or giving them any route to the real network. */
export async function createAgentConformanceNetwork(root, config, { email, sponsorEmails = [] } = {}) {
 const mailboxes = new Map([email, ...sponsorEmails].map(email => [email, createCapturedMail(email)]));
 const closeMail = () => { for (const mail of mailboxes.values()) mail.close(); };
 const mailFor = email => {
  const mail = mailboxes.get(email);
  if (!mail) throw new TypeError('Captured mail requires a declared verification principal.');
  return { read: options => mail.read(options) };
 };
 let declaration, adapter, fixtures;
 try {
  if (config !== undefined) {
   declaration = validateNetworkAdapter(Object.fromEntries(Object.entries(config).filter(([key]) => key !== 'secretSource')));
   adapter = await isolatedNetworkAdapter(root, declaration.module, denied);
  }
  fixtures = createFixtureControl(declaration?.origins ?? new Set());
 } catch (error) {
  closeMail();
  if (error instanceof NetworkAdapterError) throw new RerError('agent_network_invalid', error.message, 1);
  throw error;
 }
 return { origins: declaration?.origins ?? new Set(), mail: mailFor(email), mailFor, fixtures: { set: (origin, value) => fixtures.set(origin, value) },
 provision: async hosted => {
  if (config?.secretSource === undefined) return {};
  const secrets = await verificationSecrets(root, config.secretSource, hosted.database);
  await adapter.provision(secrets);
  return secrets;
 },
 close: async () => { closeMail(); fixtures.close(); await adapter?.close(); }, fetch: async request => {
  const capture = request.clone(), origin = new URL(request.url).origin;
  try {
   const response = declaration?.origins.has(origin) ? await adapter.fetch(request, fixtures.get(origin)) : await agentConformanceNetwork(request);
   if (response.ok) await Promise.all([...mailboxes.values()].map((mail, index) => mail.capture(index === mailboxes.size - 1 ? capture : capture.clone())));
   else void capture.body?.cancel();
   return response;
  }
  catch { void capture.body?.cancel(); throw new RerError('agent_network_failed', 'The isolated conformance network adapter failed to handle a provider request. Its default fetch export must return a Response.', 1); }
 } };
}
