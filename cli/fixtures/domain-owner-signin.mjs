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
export async function checkDomainOwnerSignin(root, bindings, ownerEmail, runPackaged) {
 const { receipt } = JSON.parse(await readFile(join(root, '.rer/deploy/production.json')));
 const value = name => bindings.find(item => item.name === name).text;
 const grant = bindings.find(item => item.type === 'send_email');
 // The original bootstrap address has since become an ordinary member.
 const member = 'recorder@workspace.example';
 const app = await runtime({ origin: receipt.origin, OWNER_EMAIL: member, MAIL_FROM: value('MAIL_FROM') });
 try {
  await app.bootstrap();
  const db = await app.db;
  await db.prepare("UPDATE oa_operators SET email=?,version=version+1 WHERE role='owner'").bind(ownerEmail).run();
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('member',?,'Recorder','member','active',1)").bind(member).run();
  const messages = [];
  const mailSender = createMailSender({ provider: value('MAIL_PROVIDER'), mode: 'production' }, { EMAIL: { async send(message) {
   assert.ok(grant.allowed_sender_addresses.includes(message.from));
   assert.ok(message.to.every(email => grant.allowed_destination_addresses.includes(email)));
   messages.push(message);
   return { messageId: 'fixture' };
  } } });
  const route = createAuthHandler(createOperatorAuth({ config: app.config, db: await app.db, mailSender, clientIp: () => '192.0.2.1' }));
  const envFile = 'owner.env';
  await writeFile(join(root, envFile), `OWNER_EMAIL=${ownerEmail}\n`, { mode: 0o600 });
  const project = await resolveProject(root);
  const ask = () => signinCommand(project, { mail: true, json: true, envFile }, {}, {
   fetch: (url, init) => route(new Request(url, init)),
  });
  const result = await ask();
  assert.equal(result.status, 202);
  assert.equal(messages.length, 1);
  const link = new URL(messages[0].text.match(/https?:\/\/\S+/)[0]);
  assert.equal(link.origin, receipt.origin);
  assert.deepEqual(messages[0].to, [ownerEmail]);
  const confirmed = await app.call('/auth/confirm', { method: 'POST', input: { token: link.searchParams.get('token') } });
  assert.equal(confirmed.status, 303);
  const session = await app.call('/auth/session', { cookie: confirmed.headers.get('set-cookie').split(';')[0] });
  assert.equal((await session.json()).operator.email, ownerEmail);
  const count = async () => (await db.prepare('SELECT count(*) AS n FROM oa_tokens').first()).n;
  const before = await count();
  for (const email of [member, 'unknown@workspace.example']) {
   await writeFile(join(root, envFile), `OWNER_EMAIL=${email}\n`);
   const ignored = await ask();
   assert.deepEqual([ignored.status, ignored.answer], [202, result.answer]);
   assert.equal(await count(), before);
   assert.equal(messages.length, 1);
  }
  await writeFile(join(root, envFile), `OWNER_EMAIL=${member}\n`);
  const savedFetch = globalThis.fetch;
  let requests = 0;
  try {
   globalThis.fetch = (url, init) => {
    assert.equal(String(url), receipt.origin + '/auth/owner-magic-link');
    requests++;
    return route(new Request(url, init));
   };
   await runPackaged(['signin', '--mail', '--env-file', envFile]);
  } finally { globalThis.fetch = savedFetch; }
  assert.equal(requests, 1);
  assert.equal(await count(), before);
  assert.equal(messages.length, 1);
  const normal = await route(new Request(new URL('/auth/magic-link', receipt.origin), { method: 'POST',
   headers: { origin: receipt.origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: member }) }));
  assert.equal(normal.status, 202);
  assert.deepEqual(messages[1].to, [member]);
  assert.equal(await count(), before + 1);
  const memberLink = new URL(messages[1].text.match(/https?:\/\/\S+/)[0]);
  const signedIn = await app.call('/auth/confirm', { method: 'POST', input: { token: memberLink.searchParams.get('token') } });
  assert.equal(signedIn.status, 303);
  const memberSession = await app.call('/auth/session', { cookie: signedIn.headers.get('set-cookie').split(';')[0] });
  assert.equal((await memberSession.json()).operator.role, 'member');
 } finally { await app.close(); }
}
