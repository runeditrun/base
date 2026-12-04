import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { presets, runtime, ORIGIN } from '../../identity/oidc/tests/fake-runtime.mjs';
import { applySql } from '../apply-sql.mjs';
import { createOwnerMailProofHandler } from '../../index.mjs';
import { MAIL_PROOF_PATH, MAIL_PROOF_PROTOCOL, mailProofSignature } from '../../mail-proof.mjs';

export async function nativeMailAdoption(t) {
 const app = await runtime(t, { ...presets(), native: { ownerMail: true } });
 const db = app.db, owner = 'owner@example.com';
 await applySql(db, `CREATE VIEW oa_operators AS SELECT id,version,email,role,status FROM people WHERE workspace='workspace-a';
  CREATE VIEW oa_bootstrap AS SELECT 'native-owner' AS claim_id;`);
 const people = () => db.prepare('SELECT * FROM people ORDER BY id').all().then(r => r.results);
 const before = await people();
 const render = fileURLToPath(new URL('../../accounts/schema/legacy-mail-proof.mjs', import.meta.url));
 const migration = execFileSync(process.execPath, [render, 'people'], { encoding: 'utf8' });
 await applySql(db, migration);
 await applySql(db, migration);
 assert.deepEqual(await people(), before);

 const secret = randomBytes(32).toString('hex'), deliveries = [];
 const deployment = { MAIL_RELAY_URL: 'https://relay.example.test/send',
  RER_DEPLOY_FINGERPRINT: 'test-fingerprint', RER_VERSION: { id: 'test-version' } };
 const proof = createOwnerMailProofHandler(mode => ({ db, mailProofDeployment: { ...deployment, MAIL_PROVIDER: mode },
  config: { origin: ORIGIN, OWNER_EMAIL: owner, SESSION_SECRET: secret, MAIL_FROM: 'sender@example.test' },
  mailSender: { async send(message) { deliveries.push(message.to); return { provider: mode, status: 'accepted', providerMessageId: '<test@relay.invalid>' }; } } }));
 async function request() {
  const input = { nonce: randomBytes(32).toString('base64url'), expiresAt: Date.now() + 45000 };
  const signature = await mailProofSignature(secret, { ...input, origin: ORIGIN, fingerprint: deployment.RER_DEPLOY_FINGERPRINT, versionId: deployment.RER_VERSION.id });
  return new Request(ORIGIN + MAIL_PROOF_PATH, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'rer-mail-proof': MAIL_PROOF_PROTOCOL },
   body: JSON.stringify({ ...input, signature }) });
 }
 async function checkModes(expected) {
  const before = deliveries.length;
  for (const mode of ['rer', 'cloudflare']) {
   const signed = await request(), replay = signed.clone();
   assert.equal((await (await proof(signed, mode)).json()).status, expected, mode);
   if (expected === 'accepted') assert.equal((await proof(replay, mode)).status, 403);
  }
  assert.deepEqual(deliveries.slice(before), expected === 'accepted' ? [[owner], [owner]] : []);
 }
 const confirm = async email => {
  assert.equal((await app.call('/auth/magic-link', { method: 'POST', input: { email } })).status, 202);
  assert.equal((await app.call('/auth/confirm', { method: 'POST', input: { token: await app.link() } })).status, 303);
 };
 await checkModes('unverified');
 await confirm('contact@example.com');
 await checkModes('unverified');
 await confirm(owner);
 await applySql(db, migration);
 assert.equal(await db.prepare('SELECT count(*) AS n FROM oc_idp_grants').first('n'), 0);
 await checkModes('accepted');
 await db.prepare("UPDATE people SET email='new@example.com' WHERE id='native-owner'").run();
 await db.prepare("UPDATE people SET email=? WHERE id='native-owner'").bind(owner).run();
 await checkModes('unverified');
 assert.equal((await app.login('google', { email: owner, email_verified: true })).status, 303);
 await checkModes('accepted');
 await db.prepare("UPDATE people SET version=version+1 WHERE id='native-owner'").run();
 await checkModes('unverified');
 await confirm(owner);
 await checkModes('accepted');
}
