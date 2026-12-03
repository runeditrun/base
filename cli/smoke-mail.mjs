import { deployEnvironment } from './deploy-inputs.mjs';
import { deployedSessionSecret } from './signin.mjs';
import { opaqueToken } from '../modules/operator-auth/crypto.mjs';
import { MAIL_PROOF_PATH, MAIL_PROOF_PROTOCOL, mailProofSignature } from '../modules/operator-auth/mail-proof.mjs';
import { safeProviderMessageId } from '../modules/mail/src/core/transport.mjs';

export async function smokeMail({ project, options, declaration, environment, origin, receipt, fetch }) {
 const { root, adapter, setupManifest } = project;
 const url = new URL(MAIL_PROOF_PATH, origin);
 const skipped = detail => ({ ran: false, detail });
 const request = async (method, init) => {
  try { return await fetch(url, { ...init, method, redirect: 'manual', signal: AbortSignal.timeout(30000) }); }
  catch { throw new Error(method === 'POST' ? 'the Worker did not confirm the send; check the owner inbox or recorder before trying again' : 'the Worker did not answer the mail capability check'); }
 };
 const capability = await request('HEAD');
 if (capability.headers.get('rer-mail-proof') !== MAIL_PROOF_PROTOCOL) {
  if (capability.status >= 500) throw new Error(`the mail capability check answered HTTP ${capability.status}`);
  return skipped('this release does not expose a deployed mail proof');
 }
 if (capability.headers.get('rer-mail-proof-availability') === 'off') return skipped('this deployment has no eligible mail sender or walk recorder');
 const { worker, fingerprint, provider: { versionId } = {}, source } = receipt;
 if (!worker || !fingerprint || !versionId) throw new Error('the checkout has no recorded Worker identity for the mail proof');
 const { env } = await deployEnvironment({ root, options: { ...options, dryRun: true }, declaration, setupManifest, settings: adapter.hooks?.secrets ?? adapter.settings, localOnlyKeys: adapter.localOnlyKeys ?? [] });
 const { value: secret } = await deployedSessionSecret({ root, environment, declaration, adapter, env });
 if (!secret) throw new Error('this checkout has no deployment session secret to authorize the mail proof');
 const nonce = opaqueToken(), expiresAt = Date.now() + 45_000;
 const signature = await mailProofSignature(secret, { origin, fingerprint, versionId, nonce, expiresAt });
 const response = await request('POST', { headers: { 'content-type': 'application/json', accept: 'application/json', origin }, body: JSON.stringify({ nonce, expiresAt, signature }) });
 const answer = response.ok && await response.json().catch(() => null);
 if (!answer) {
  await response.body?.cancel().catch(() => {});
  throw new Error(`the Worker did not confirm the mail proof (HTTP ${response.status})`);
 }
 if (answer.protocol !== MAIL_PROOF_PROTOCOL || answer.versionId !== versionId || answer.version !== source.version) throw new Error('the mail proof answered for another Worker version');
 if (answer.status === 'off') return skipped('this deployment has no eligible mail sender or walk recorder');
 if (answer.status === 'unverified') return skipped('the deployment has no verified company owner mailbox');
 const providerMessageId = safeProviderMessageId(answer.providerMessageId);
 if (answer.status !== 'accepted' || !providerMessageId || !['recorder', 'cloudflare'].includes(answer.mode)) throw new Error('the Worker did not receive a provider message ID; check the owner inbox or recorder before trying again');
 return { worker, versionId, ...(answer.version ? { version: answer.version } : {}), mode: answer.mode, providerMessageId,
  detail: `${worker} ${answer.version ? `${answer.version} ` : ''}(${versionId}) sent one owner message ${answer.mode === 'recorder' ? 'to the walk recorder' : 'through Cloudflare'}; provider message ID ${providerMessageId}` };
}
