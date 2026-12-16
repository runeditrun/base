import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { database, bundle, stage } from './regression-helpers.mjs';
import { AuthStore } from '../../operator-auth/accounts/store.mjs';
import { reserveProof } from '../../operator-auth/mail-proof-reservation.mjs';
import { policy as validatePolicy } from '../catalogue.mjs';
import { verifiedOwnerMailboxStatements } from '../../operator-auth/accounts/owner-mailbox.mjs';

export async function verifyMailRestore(t) {
 const marker = await readFile(new URL('../../operator-auth/accounts/schema/local-mail-authority.sql', import.meta.url),'utf8');
 const ddl = ['CREATE TABLE people(id TEXT PRIMARY KEY,version INTEGER,email TEXT)',
  'CREATE VIEW oa_mail_proof_owner AS SELECT id,version,email FROM people',
  'CREATE TABLE oa_owner_mailboxes(operator_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE, operator_version INTEGER,email TEXT)',
  marker, 'CREATE TABLE oa_limits(key TEXT PRIMARY KEY,window INTEGER,count INTEGER)',
  'CREATE TABLE oa_business_opens(id TEXT PRIMARY KEY)', 'CREATE TABLE oc_owner_claims(jti TEXT PRIMARY KEY)', 'CREATE TABLE oc_idp_grants(jti TEXT PRIMARY KEY)'];
 const local = ['oa_owner_mailboxes','oa_local_mail_authority','oa_business_opens'];
 const policy = { product:'fixture', includeTables:['oc_owner_claims','oc_idp_grants'], replaceableTables:['people'] };
 for (const name of local) assert.throws(() => validatePolicy({...policy,includeTables:[name]}), /platform-owned/);
 const source = await database(t,ddl,policy), target = await database(t,ddl,policy);
 for (const { db } of [source,target]) {
  await db.prepare("INSERT INTO people VALUES('owner',1,'owner@example.test')").run();
  await db.prepare("INSERT INTO oa_business_opens VALUES('pending')").run();
  await db.batch(verifiedOwnerMailboxStatements(db,{id:'owner',version:1},'owner@example.test'));
 }
 const store = new AuthStore(target.db);
 async function checkModes(authorized) {
  for (const mode of ['rer', 'cloudflare']) {
   const key = 'mail-proof:' + crypto.randomUUID();
   const reservation = await reserveProof(store, mode, key, 0, 'owner@example.test');
   assert.deepEqual(reservation, authorized ? { key } : null, mode);
  }
 }
 await checkModes(true);
 const history = ['oc_owner_claims','oc_idp_grants'];
 for (const name of history) await source.db.prepare(`INSERT INTO ${name} VALUES('spent')`).run();
 const archive = await bundle(source.service);
 for (const name of local) assert.ok(!archive.manifest.tables.some(table => table.name === name));
 const id = await stage(target.service,archive);
 await assert.rejects(target.service.imports.finalize(id,{archiveHash:'0'.repeat(64)}), /archive_checksum/);
 const count = name => target.db.prepare('SELECT count(*) AS n FROM '+name).first('n');
 for (const name of local) assert.equal(await count(name),1);
 await checkModes(true);
 assert.equal((await target.service.imports.finalize(id,{archiveHash:archive.closing.archiveHash})).phase,'complete');
 for (const name of local) assert.equal(await count(name),0);
 for (const name of history) assert.deepEqual((await target.db.prepare('SELECT jti FROM '+name).all()).results,[{jti:'spent'}]);
 await checkModes(false);
 await target.db.batch(verifiedOwnerMailboxStatements(target.db,{id:'owner',version:1},'owner@example.test'));
 await checkModes(true);

 // An edition with a durable restore counter need not have the local marker.
 await target.db.prepare('DROP TABLE oa_local_mail_authority').run();
 await target.db.prepare('CREATE TABLE restores(generation INTEGER)').run();
 await target.db.prepare('INSERT INTO restores VALUES(0)').run();
 const generation = 'SELECT generation FROM restores';
 const confirm = () => target.db.batch(verifiedOwnerMailboxStatements(target.db,{id:'owner',version:1},'owner@example.test',generation));
 const reserve = () => reserveProof(store,'recorder','mail-proof:'+crypto.randomUUID(),0,'owner@example.test',generation);
 assert.equal(await reserve(),null); // Plain mailbox from before adoption.
 await confirm();
 assert.ok(await reserve());
 await target.db.prepare('UPDATE restores SET generation=1').run();
 assert.equal(await reserve(),null);
 await confirm();
 assert.ok(await reserve());
 await target.db.prepare('INSERT INTO restores VALUES(1)').run();
 assert.equal(await reserve(),null);
 await target.db.prepare('DELETE FROM restores').run();
 assert.equal(await reserve(),null);
}
