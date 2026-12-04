import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { main as owner } from '../../modules/deploy-kit/owner-cli.mjs';
import { deployProviderFixture } from './deploy-provider.mjs';
import { productionSender } from './production-sender.mjs';

const mailbox = 'owner@workspace.example';
const narrow = {name:'EMAIL', allowed_sender_addresses:[productionSender], allowed_destination_addresses:[mailbox]};
const expanded = {...narrow, allowed_sender_addresses:[productionSender, 'staff@workspace.example'], allowed_destination_addresses:[mailbox, 'support@workspace.example']};

async function recorder(t) {
 const f = await deployProviderFixture(t, {r2:[], d1:[{binding:'DB'}], secrets:[{binding:'OWNER_EMAIL', environment:'OWNER_EMAIL', optional:true}]});
 const statePath = join(f.root, '.rer/deploy/production.json');
 const envFile = join(f.root, 'deploy.env');
 const setGrant = grant => writeFile(envFile, `MAIL_PROVIDER=cloudflare\nMAIL_FROM=${productionSender}\nMAIL_SEND_EMAIL=${JSON.stringify([grant])}\n`, {mode:0o600});
 process.env.OWNER_EMAIL = mailbox;
 await setGrant(narrow);
 assert.equal(await f.run('--env-file','deploy.env'), 0);
 const db = f.provider.state.databases[0].db;
 db.exec("CREATE TABLE oa_operators(id TEXT, role TEXT, status TEXT, email TEXT, created_at INTEGER); CREATE TABLE oa_bootstrap(claim_id TEXT)");
 db.prepare("INSERT INTO oa_operators VALUES('owner','owner','active',?,1)").run(mailbox);
 db.exec("INSERT INTO oa_bootstrap VALUES('owner')");
 delete process.env.OWNER_EMAIL;
 await setGrant(expanded);
 return {...f, statePath, read:async () => JSON.parse(await readFile(statePath))};
}

export async function checkPendingGrantRecovery(t) {
 const f = await recorder(t);
 // The uploaded answer is already serving. Lose its first version readback, then
 // retry with the fingerprint-only custody format used by older controllers.
 const {state} = f.provider, previous = (await f.read()).receipt;
 const fetch = globalThis.fetch;
 let uploaded = false;
 try {
  globalThis.fetch = async (url, init) => {
   if (uploaded && new URL(url).pathname.endsWith('/versions/' + state.version.id))
    return Response.json({success:false, errors:[]}, {status:403});
   const response = await fetch(url, init);
   if (init?.method === 'PUT' && new URL(url).searchParams.has('bindings_inherit')) uploaded = true;
   return response;
  };
  assert.equal(await f.run('--env-file','deploy.env'), 1);
 } finally { globalThis.fetch = fetch; }
 const lost = await f.read();
 assert.deepEqual(lost.receipt, previous);
 assert.equal(lost.pendingUpload.provider, undefined);
 assert.deepEqual(lost.pendingUpload.previous, previous.provider);
 delete lost.pendingUpload.domainMail;
 await writeFile(f.statePath, JSON.stringify(lost));
 const uploads = state.versions.length, serving = state.version.id;
 assert.equal(await f.run(), 0);
 const recovered = await f.read();
 assert.deepEqual({uploads:state.versions.length - uploads, grant:recovered.receipt.config.send_email},
  {uploads:0, grant:[expanded]}, 'retry must complete the serving grant without another upload');
 assert.equal(recovered.receipt.provider.versionId, serving);
 assert.equal(recovered.pendingUpload, undefined);
 await writeFile(f.statePath, JSON.stringify(lost));
 await writeFile(join(f.root,'deploy.env'), 'MAIL_PROVIDER=cloudflare\n');
 assert.equal(await f.run('--env-file','deploy.env'), 0);
 assert.deepEqual((await f.read()).receipt.config.send_email,[expanded]);
 assert.equal(state.versions.length,uploads);


 // Replay the same lost response with incomplete provider evidence. Even two
 // agreeing readbacks cannot authorize a grant that differs from the fingerprint.
 await writeFile(f.statePath, JSON.stringify(lost));
 const writes = state.writes.length;
 const rewrite = bindings => bindings.map(row => row.type === 'send_email' ? {type:'send_email', ...narrow} : row);
 state.settings.bindings = rewrite(state.settings.bindings);
 state.version.resources.bindings = rewrite(state.version.resources.bindings);
 assert.notEqual(await f.run(), 0);
 assert.notEqual(await f.run('--env-file','deploy.env'), 0);
 const refused = await f.read();
 assert.deepEqual(refused.receipt, previous);
 assert.equal(refused.pendingUpload.fingerprint, lost.pendingUpload.fingerprint);
 assert.deepEqual(refused.pendingUpload.previous, previous.provider);
 assert.equal(state.version.id, serving);
 assert.equal(state.writes.length, writes);
 // A complete new answer can supersede the interrupted choice. Interrupt only
 // routing this time, then use the owner's explicit mail-off selection.
 const updated = {...expanded, allowed_destination_addresses:[mailbox,'billing@workspace.example']};
 await writeFile(join(f.root,'deploy.env'), `MAIL_PROVIDER=cloudflare\nMAIL_FROM=${productionSender}\nMAIL_SEND_EMAIL=${JSON.stringify([updated])}\n`);
 f.provider.fail('GET', /\/workers\/scripts\/[^/]+\/subdomain$/, {status:403});
 assert.equal(await f.run('--env-file','deploy.env'),1);
 assert.deepEqual((await f.read()).pendingUpload.domainMail.send_email,[updated]);
 await writeFile(join(f.root,'deploy.env'), 'MAIL_PROVIDER=none\n');
 assert.equal(await f.run('--env-file','deploy.env'),0);
 assert.equal((await f.read()).receipt.config.send_email,undefined);
}

export async function checkGrantReadback(t, operation, importReadback) {
 const f = await recorder(t);
 const {state} = f.provider, before = await f.read();
 const original = globalThis.fetch;
 let uploaded = false, altered = false;
 if (importReadback) await appendFile(join(f.root,'deploy.env'),'RER_IMPORT_DOOR=off\n');
 if (operation === 'health') assert.equal(await f.run('--env-file','deploy.env'), 0);
 const writes = state.writes.length;
 try {
  globalThis.fetch = async (url, init) => {
   const response = await original(url, init);
   if (init?.method === 'PUT' && new URL(url).searchParams.has('bindings_inherit')) uploaded = true;
   if ((uploaded || operation === 'health') && new URL(url).pathname.endsWith('/versions/' + state.version.id)) {
    const body = await response.json();
    const resources = body.result.resources;
    if (importReadback) {
     assert.equal(resources.bindings.find(row => row.name === 'RER_IMPORT_DOOR')?.text,'off');
     resources.bindings = resources.bindings.filter(row => row.name !== 'RER_IMPORT_DOOR');
     if (importReadback === 'on') resources.bindings.push({name:'RER_IMPORT_DOOR',type:'plain_text',text:'on'});
    } else resources.bindings.find(row => row.type === 'send_email').allowed_destination_addresses = [mailbox];
    altered = true;
    return Response.json(body);
   }
   return response;
  };
  if (operation === 'health') {
   await assert.rejects(owner(['health','--environment','production','--declaration','deploy.json'], process.env, {cwd:f.root}), /binding-readback-mismatch/);
   assert.equal(state.writes.length, writes);
  } else {
   assert.notEqual(await f.run('--env-file','deploy.env'), 0, 'deploy must refuse unconfirmed binding readback');
   const rejected = await f.read();
   assert.deepEqual(rejected.receipt, before.receipt);
   assert.deepEqual(rejected.pendingUpload.domainMail.send_email, [expanded]);
  }
  assert.equal(altered,true);
 } finally { globalThis.fetch = original; }
}
