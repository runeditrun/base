import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveProject } from '../project.mjs';
import { signinCommand } from '../signin.mjs';
import { createMailSender } from '../../modules/mail/index.mjs';
import { createAuthHandler, createOperatorAuth } from '../../modules/operator-auth/index.mjs';
import { runtime } from '../../modules/operator-auth/tests/runtime.mjs';

// Use the uploaded grant at the mail edge, and redeem the resulting link
// against the same operator-auth D1 installation that issued it.
export async function checkDomainOwnerSignin(root, bindings, ownerEmail) {
 const { receipt } = JSON.parse(await readFile(join(root, '.rer/deploy/production.json')));
 const value = name => bindings.find(item => item.name === name).text;
 const grant = bindings.find(item => item.type === 'send_email');
 const app = await runtime({ origin: receipt.origin, OWNER_EMAIL: ownerEmail, MAIL_FROM: value('MAIL_FROM') });
 try {
  await app.bootstrap();
  const messages = [];
  const mailSender = createMailSender({ provider: value('MAIL_PROVIDER'), mode: 'production' }, { EMAIL: { async send(message) {
   assert.ok(grant.allowed_sender_addresses.includes(message.from));
   assert.deepEqual(message.to, [ownerEmail]);
   assert.ok(grant.allowed_destination_addresses.includes(ownerEmail));
   messages.push(message);
   return { messageId: 'fixture' };
  } } });
  const route = createAuthHandler(createOperatorAuth({ config: app.config, db: await app.db, mailSender, clientIp: () => '192.0.2.1' }));
  const envFile = 'owner.env';
  await writeFile(join(root, envFile), `OWNER_EMAIL=${ownerEmail}\n`, { mode: 0o600 });
  const result = await signinCommand(await resolveProject(root), { mail: true, json: true, envFile }, {}, {
   fetch: (url, init) => route(new Request(url, init)),
  });
  assert.equal(result.status, 202);
  assert.equal(messages.length, 1);
  const link = new URL(messages[0].text.match(/https?:\/\/\S+/)[0]);
  assert.equal(link.origin, receipt.origin);
  const confirmed = await app.call('/auth/confirm', { method: 'POST', input: { token: link.searchParams.get('token') } });
  assert.equal(confirmed.status, 303);
  const session = await app.call('/auth/session', { cookie: confirmed.headers.get('set-cookie').split(';')[0] });
  assert.equal((await session.json()).operator.email, ownerEmail);
 } finally { await app.close(); }
}
