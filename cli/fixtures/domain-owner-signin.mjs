import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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
  let delivery, started;

  const mailSender = createMailSender({ provider: value('MAIL_PROVIDER'), mode: 'production' }, { EMAIL: { async send(message) {
   assert.ok(grant.allowed_sender_addresses.includes(message.from));
   assert.ok(message.to.every(email => grant.allowed_destination_addresses.includes(email)));
   messages.push(message);
   if (delivery) { started(); await delivery; }
   return { messageId: 'fixture' };
  } } });
  const work = [];
  const drain = () => Promise.all(work.splice(0));
  const route = createAuthHandler(createOperatorAuth({ waitUntil: promise => work.push(promise), config: app.config, db: await app.db, mailSender, clientIp: () => '192.0.2.1' }));
  const envFile = 'owner.env';
  await writeFile(join(root, envFile), `OWNER_EMAIL=${ownerEmail}\n`, { mode: 0o600 });
  const project = await resolveProject(root);
  const ask = () => signinCommand(project, { mail: true, json: true, envFile }, {}, {
   fetch: (url, init) => route(new Request(url, init)),
  });
  const result = await ask();
  await drain();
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
   await drain();
   assert.deepEqual([ignored.status, ignored.answer], [202, result.answer]);
   assert.equal(await count(), before);
   assert.equal(messages.length, 1);
  }
  const entering = new Promise(resolve => { started = resolve; });
  let release;
  delivery = new Promise((_, reject) => { release = () => reject(Object.assign(new Error('local recorder refusal'), {code:'E_RECIPIENT_NOT_ALLOWED'})); });
  await writeFile(join(root, envFile), `OWNER_EMAIL=${ownerEmail}\n`);
  const timer = setTimeout(release, 5000);
  try {
   const queued = await ask();
   assert.deepEqual([queued.status, queued.answer], [202, result.answer]);
   // The response is already public while the recorder still holds delivery.
   await entering;
   assert.equal(work.length, 1);
   assert.equal((await db.prepare('SELECT count(*) AS n FROM oa_tokens WHERE revoked_at IS NOT NULL').first()).n, 0);
  } finally { clearTimeout(timer); release(); await drain(); }
  delivery = undefined;
  assert.equal((await db.prepare('SELECT count(*) AS n FROM oa_tokens WHERE revoked_at IS NOT NULL').first()).n, 1);
  await writeFile(join(root, envFile), `OWNER_EMAIL=${member}\n`);
  const savedFetch = globalThis.fetch;
  let requests = 0, missingEndpoint = false;
  try {
   globalThis.fetch = (url, init) => {
    assert.equal(String(url), receipt.origin + '/auth/owner-magic-link');
    requests++;
    if (missingEndpoint) return new Response(null, {status:404});
    return route(new Request(url, init));
   };
   const command = ['signin', '--mail', '--env-file', envFile];
   await runPackaged(command);
   const manifest = join(root, 'package.json'), saved = await readFile(manifest, 'utf8');
   const vendored = JSON.parse(saved);
   delete vendored.devDependencies['@runeditrun/rer'];
   const entry = join(root, 'scripts/rer.mjs');
   await mkdir(join(root,'scripts'), {recursive:true});
   await writeFile(entry, "throw new Error('unexpected vendored dispatch')");
   try {
    await writeFile(manifest, JSON.stringify(vendored));
    await runPackaged(command);
    missingEndpoint = true;
    await runPackaged(command, 1);
   } finally { await writeFile(manifest, saved); await rm(entry); }
  } finally { globalThis.fetch = savedFetch; }
  await drain();
  assert.equal(requests, 3);
  assert.equal(await count(), before + 1);
  assert.equal(messages.length, 2);
  const normal = await route(new Request(new URL('/auth/magic-link', receipt.origin), { method: 'POST',
   headers: { origin: receipt.origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: member }) }));
  await drain();
  assert.equal(normal.status, 202);
  assert.deepEqual(messages[2].to, [member]);
  assert.equal(await count(), before + 2);
  const memberLink = new URL(messages[2].text.match(/https?:\/\/\S+/)[0]);
  const signedIn = await app.call('/auth/confirm', { method: 'POST', input: { token: memberLink.searchParams.get('token') } });
  assert.equal(signedIn.status, 303);
  const memberSession = await app.call('/auth/session', { cookie: signedIn.headers.get('set-cookie').split(';')[0] });
  assert.equal((await memberSession.json()).operator.role, 'member');
 } finally { await app.close(); }
}
