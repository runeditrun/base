import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { shared } from './shared.mjs';
import { smokeDeclaration } from './smoke-declaration.mjs';
import { HOSTED_ORIGIN as origin, serveHosted } from './hosted-output.mjs';
import { bootstrapOwner, hostedRequest, ownerBindings, ownerClaim, ownerKeys, ownerSession } from './hosted-owner.mjs';

const owner = 'owner@example.test';
const relay = 'https://127.0.0.1:24443/api/managed-mail/send';

export async function localSmoke(project, options, declaration, run) {
 const { root, adapter } = project;
 const { loadInstallerSeed } = await shared('setup-manifest.mjs');
 const manifest = project.setupManifest ?? (await loadInstallerSeed(root, adapter)).manifest;
 const claim = manifest.steps.find(step => step.type === 'owner-claim');
 const generated = Object.fromEntries(manifest.fields.filter(field => field.kind === 'secret' && field.generate)
  .map(field => [field.name, randomBytes(32).toString(field.generate)]));
 const sessionKey = adapter.hooks?.sessionSecretKey ?? 'SESSION_SECRET';
 const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
 const source = { version, sha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() };
 const receipt = { worker: 'local-smoke', source, fingerprint: randomBytes(32).toString('hex'), provider: { versionId: randomUUID() } };
 const smoke = smokeDeclaration(project.descriptor);
 const signedIn = smoke && [smoke, ...smoke.steps, ...(smoke.cleanup ?? [])].some(item => item.as === 'signed-in');
 if (signedIn && !['setup-token', 'signed'].includes(claim?.mode)) throw new Error('Local signed-in smoke requires a declared owner claim.');
 const keys = signedIn && claim.mode === 'signed' ? await ownerKeys(root, {}, { email: owner }) : { token: generated[claim?.tokenField] };
 const bindings = { ...generated, ...(keys.pair ? ownerBindings(keys, { claim, native: {}, email: owner }) : {}),
  [claim?.emailField ?? 'OWNER_EMAIL']: owner, MAIL_FROM: 'sender@example.test', MAIL_API_KEY: 'local-recorder',
  MAIL_PROVIDER: options.local === 'none' ? 'none' : 'rer', MAIL_RELAY_URL: relay,
  RER_DEPLOY_SOURCE: source.sha, RER_DEPLOY_VERSION: version, RER_DEPLOY_FINGERPRINT: receipt.fingerprint, RER_VERSION: { id: receipt.provider.versionId } };
 const deliveries = [];
 let unexpectedOutbound = false;
 const runtime = await serveHosted(root, { declaration, bindings, smokeAccount: signedIn, outboundService: async request => {
  const mail = request.url === relay && request.method === 'POST' ? await request.json().catch(() => null) : null;
  if (mail?.to !== owner || mail.subject !== 'Run Edit Run mail check') {
   unexpectedOutbound = true;
   return new Response(null, { status: 403 });
  }
  const messageId = `<${randomUUID()}@recorder.invalid>`;
  deliveries.push(messageId);
  return Response.json({ messageId }, { status: 202 });
 } });
 try {
  const fetch = hostedRequest(runtime);
  if (signedIn) {
   const ticket = await ownerClaim({ claim, hosted: runtime, keys, email: owner });
   const response = await bootstrapOwner({ hosted: runtime, request: fetch, native: {}, claim, keys, email: owner, ...ticket });
   const { failure } = await ownerSession(response);
   if (failure) throw new Error(failure);
  }
  return await run({ origin, receipt, fetch, local: {
   sessionSecret: bindings[sessionKey], rows: runtime.smokeRows,
   verifyRecorder(mail) {
    const ok = !unexpectedOutbound && (options.local === 'none'
     ? mail?.ok && mail.ran === false && deliveries.length === 0 && mail.status === 'none'
     : mail?.mode === 'recorder' && mail.status === 'accepted' && deliveries.length === 1 && deliveries[0] === mail.providerMessageId);
    return { ok, deliveries: deliveries.length, detail: unexpectedOutbound ? 'the Worker attempted unexpected outbound traffic'
     : `${deliveries.length} ${deliveries.length === 1 ? 'delivery' : 'deliveries'}, ${ok ? (deliveries.length ? 'receipt matched' : 'explicit mail-off confirmed') : 'receipt mismatch'}` };
   },
  } });
 } finally { await runtime.close(); }
}
