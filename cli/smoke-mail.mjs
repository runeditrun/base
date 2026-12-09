import { deployEnvironment } from './deploy-inputs.mjs';
import { deployedSessionSecret } from './signin.mjs';
import { opaqueToken } from '../modules/operator-auth/crypto.mjs';
import { MAIL_PROOF_PATH, MAIL_PROOF_PROTOCOL, mailProofSignature } from '../modules/operator-auth/mail-proof.mjs';
import { safeProviderMessageId } from '../modules/mail/src/core/transport.mjs';

export async function smokeMail({ project, options, declaration, environment, origin, receipt, fetch, local }) {
 const { root, adapter, setupManifest } = project;
 const { worker, fingerprint, provider: { versionId } = {}, source } = receipt;
 const identity = [worker ?? origin, source.version, versionId && `(${versionId})`].filter(Boolean).join(' ');
 const url = new URL(MAIL_PROOF_PATH, origin);
 const off = () => ({ ran: false, ...(local ? { status: 'none' } : {}), detail: `${identity} has mail off` });
 const fail = detail => { throw new Error(`${identity} ${detail}`); };
 const request = async (method, init) => {
  try { return await fetch(url, { ...init, headers: { ...init?.headers, 'rer-mail-proof': MAIL_PROOF_PROTOCOL }, method, redirect: 'manual', signal: AbortSignal.timeout(30000) }); }
  catch { return fail(method === 'POST' ? 'did not confirm the send. Check the owner inbox or recorder before trying again' : 'did not answer the mail capability check'); }
 };
 const capability = await request('HEAD');
 if (!capability.ok || capability.headers.get('rer-mail-proof') !== MAIL_PROOF_PROTOCOL) {
  if (capability.status >= 500) return fail(`answered HTTP ${capability.status} to the mail capability check`);
  return fail(`does not expose a mail proof that can verify its sender at ${MAIL_PROOF_PATH}. Mount the shared owner-mail route in the Worker (Base edition authoring guide)`);
 }
 const availability = capability.headers.get('rer-mail-proof-availability');
 if (availability === 'none') return off();
 if (availability !== 'available') return fail('cannot verify its configured mail sender');
 if (!worker || !fingerprint || !versionId) return fail('has no complete Worker identity in this checkout’s deployment record');
 const secret = local ? local.sessionSecret : await sessionSecret();
 if (!secret) return fail('needs the deployment session secret from the checkout that deployed it to authorize the mail proof');
 const nonce = opaqueToken(), expiresAt = Date.now() + 45_000;
 const signature = await mailProofSignature(secret, { origin, fingerprint, versionId, nonce, expiresAt });
 const response = await request('POST', { headers: { 'content-type': 'application/json', accept: 'application/json', origin }, body: JSON.stringify({ nonce, expiresAt, signature }) });
 const answer = response.ok && await response.json().catch(() => null);
 if (!answer) {
  await response.body?.cancel().catch(() => {});
  return fail(`did not confirm the mail proof (HTTP ${response.status})`);
 }
 if (answer.protocol !== MAIL_PROOF_PROTOCOL || answer.versionId !== versionId || answer.version !== source.version) return fail('did not answer for the recorded Worker version');
 if (answer.status === 'none') return fail('advertised an available sender but answered the signed mail proof with mail off');
 if (answer.status === 'unverifiable') return fail('cannot verify its configured mail sender');
 if (answer.status === 'unverified') return { ran: false, status: 'unverified', detail: `${identity} has no verified owner mailbox yet. Expected until the owner's first verified sign-in (or the first one after the owner address changes); not a fault, nothing to fix. No test mail was sent` };
 const providers = { recorder: 'walk recorder', cloudflare: 'Cloudflare', rer: 'RER managed relay' };
 if (!Object.hasOwn(providers, answer.mode)) return fail('returned an unknown sender for the owner sender test');
 const provider = providers[answer.mode];
 const result = { worker, versionId, ...(answer.version ? { version: answer.version } : {}), mode: answer.mode };
 if (answer.status === 'rejected' || answer.status === 'rate_limited') {
  const outcome = answer.status === 'rejected' ? 'refused' : 'rate-limited';
  return { ...result, ok: false, status: answer.status, detail: `${identity} · ${provider} ${outcome} the owner sender test` };
 }
 const providerMessageId = safeProviderMessageId(answer.providerMessageId);
 if (answer.status !== 'accepted' || !providerMessageId) return { ...result, ok: false, status: 'unconfirmed',
  detail: `${identity} · ${provider} did not confirm acceptance of the owner sender test. Check the owner inbox or recorder before trying again` };
 return { ...result, status: 'accepted', providerMessageId,
  detail: `${identity} · ${provider} accepted one owner sender test with message ID ${providerMessageId}` };

 async function sessionSecret() {
  const { env } = await deployEnvironment({ root, options: { ...options, dryRun: true }, declaration, setupManifest, settings: adapter.hooks?.secrets ?? adapter.settings, localOnlyKeys: adapter.localOnlyKeys ?? [] });
  return (await deployedSessionSecret({ root, environment, declaration, adapter, env })).value;
 }
}
