import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { database,bundle,stage } from './regression-helpers.mjs';
import { createPortability } from '../index.mjs';
import { requireEmptyTables } from '../restore-empty.mjs';
import { verifyMailRestore } from './restore-mail-authority.mjs';
import { verifyFirstRunStarter } from './first-run-starter.mjs';
import { verifyErasureWithinHostedLimit } from '../../erasure/tests/hosted-limit.mjs';
import { withFirstRun } from '../../first-run/index.mjs';

// A company's only older backup still loads after somebody was erased, without that person.
async function verifyBackupFromBeforeAnErasure(t) {
  const ddl=['CREATE TABLE people(id TEXT PRIMARY KEY,name TEXT,status TEXT)',
    'CREATE TABLE notes(id TEXT PRIMARY KEY,person TEXT NOT NULL REFERENCES people(id),body TEXT)',
    'CREATE TABLE files(id TEXT PRIMARY KEY,person TEXT NOT NULL REFERENCES people(id),storage_key TEXT NOT NULL)',
    'CREATE TABLE audit(id TEXT PRIMARY KEY,subject TEXT,details TEXT)','CREATE TABLE mail(id TEXT PRIMARY KEY,message TEXT)',
    (await readFile(new URL('../../company-stops/schema/0001_company_stops.sql',import.meta.url),'utf8')).replace(/^--.*\n/gm,'').split(';\n')[0]];
  const stop=(place,mark,email,words)=>`INSERT INTO rer_stops VALUES(${place},'${mark.repeat(64)}',${email},'2026-03-31T23:59:59.999Z','${words}',NULL)`;
  const policy={product:'fixture',buckets:{FILES:{prefix:'people/',objectReferences:{table:'files',keyColumn:'storage_key'}}}};
  const source=await database(t,ddl,policy),{db,bucket,service}=source,erased=['Wren Halloway','person-wren-0001','wren@fixture.test'];
  await db.batch(["INSERT INTO people VALUES('person-asa-0001','Asa Alder','lead'),('person-wren-0001','Wren Halloway','lead')",
    "INSERT INTO notes VALUES('note-1','person-asa-0001','Called'),('note-2','person-wren-0001','Called')",
    "INSERT INTO files VALUES('file-1','person-asa-0001','people/asa'),('file-2','person-wren-0001','people/wren')",
    "INSERT INTO audit VALUES('audit-2','person-wren-0001','{\"name\":\"Wren Halloway\"}'),('audit-1','person-asa-0001','{\"status\":\"lead\"}')",
    `INSERT INTO mail VALUES('mail-1','{"text":"Hello Asa Alder"}'),('mail-2','{"text":"Dear Wren Halloway, thank you"}')`,stop(1,'a',"'wren@fixture.test'",'Wren Halloway at the counter')].map(sql=>db.prepare(sql)));
  for(const name of ['asa','wren'])await bucket.put('people/'+name,name);
  const older=await bundle(service);
  await db.batch([db.prepare("DELETE FROM notes WHERE id='note-2'"),db.prepare("DELETE FROM files WHERE id='file-2'"),db.prepare("DELETE FROM people WHERE id='person-wren-0001'"),db.prepare("DELETE FROM mail WHERE id='mail-2'"),
    db.prepare("UPDATE audit SET subject='erased:0123456789abcdef',details='{}' WHERE id='audit-2'"),
    db.prepare("UPDATE rer_stops SET email=NULL,said_to='Kept' WHERE place=1"),db.prepare(stop(2,'b',"'late@fixture.test'",'Phone')),
    ...await service.erasureStatements('notes',{id:'note-2'}),...await service.erasureStatements('files',{id:'file-2'}),...await service.erasureStatements('people',{id:'person-wren-0001'}),
    ...await service.redactionStatements(),...await service.invalidateTransfersStatements()]);
  await bucket.delete('people/wren');
  const later=await bundle(service),{sourceIdentity,epoch,journal}=later.manifest;
  const laterJournal={sourceIdentity,epoch,journal,records:async function*(){yield* later.records;}};
  const target=await database(t,ddl,policy),done=await target.service.imports.finalize(await stage(target.service,older),{archiveHash:older.closing.archiveHash,laterJournal});
  assert.deepEqual(done.leftOut,{tables:[{name:'files',records:1},{name:'mail',records:1},{name:'notes',records:1},{name:'people',records:1}],files:1,anonymous:2});
  // Who asked not to be written to: the erased person still counts, unnamed, and so does one who asked after this backup.
  assert.deepEqual((await target.db.prepare('SELECT place,email,said_to FROM rer_stops ORDER BY place').all()).results,
    [{place:1,email:null,said_to:'Kept'},{place:2,email:'late@fixture.test',said_to:'Phone'}]);
  const read=async table=>(await target.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results;
  assert.deepEqual([(await read('people')).map(p=>p.name),(await read('notes')).map(n=>n.id),(await read('mail')).map(m=>m.id)],[['Asa Alder'],['note-1'],['mail-1']]);
  assert.deepEqual((await read('audit')).map(a=>a.subject),['person-asa-0001','erased:0123456789abcdef']);
  // Lists page by rowid, so rows keep the order they were written in, not their key's.
  assert.deepEqual((await target.db.prepare('SELECT id FROM audit ORDER BY rowid').all()).results.map(a=>a.id),['audit-2','audit-1']);
  assert.deepEqual((await target.bucket.list()).objects.map(o=>o.key),['people/asa']);
  // Neither the restored store nor what the import kept of the archive names the person.
  const names=(await target.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB '_cf*'").all()).results.map(r=>r.name);
  for(const name of names){const text=JSON.stringify((await target.db.prepare(`SELECT * FROM "${name}"`).all()).results);for(const value of erased)assert.equal(text.includes(value),false,name);}
  assert.equal((await target.db.prepare('SELECT COUNT(*) AS n FROM rer_portability_segments').first()).n,0);
  // The restored store knows the erasure, so the older archive alone stays refused.
  await target.db.batch(['notes','files','mail','audit','people','rer_stops'].map(name=>target.db.prepare(`DELETE FROM ${name}`)));await target.bucket.delete('people/asa');
  await assert.rejects(stage(target.service,older),/erasure_epoch/);
}

const laterFrom=archive=>({sourceIdentity:archive.manifest.sourceIdentity,epoch:archive.manifest.epoch,journal:archive.manifest.journal,records:async function*(){yield* archive.records;}});
// An erasure that names no row, and what customers said since, are read from the later backup's own rows.
async function verifyRedactionsAndStopsSinceABackup(t) {
  const ddl=['CREATE TABLE people(id TEXT PRIMARY KEY,name TEXT,email TEXT UNIQUE,stage TEXT,data TEXT)',
    'CREATE TABLE notes(id TEXT PRIMARY KEY,person TEXT NOT NULL REFERENCES people(id),body TEXT)',
    'CREATE TABLE no_mail(address TEXT PRIMARY KEY)','CREATE TABLE withdrawals(id TEXT PRIMARY KEY,person TEXT NOT NULL REFERENCES people(id))'];
  const policy={product:'fixture',buckets:{FILES:{prefix:'letters/'}},contactStops:{no_mail:'stopped',people:['data.optOut']}};
  const source=await database(t,ddl,policy),{db,bucket,service}=source;
  await db.batch([`INSERT INTO people VALUES('p-1','Asa Alder','asa@example.test','lead','{"optOut":false}'),('p-2','Wren Halloway','wren@example.test','lead','{}'),('p-3','Tamsin Okonedo','tamsin@example.test','won','{}'),('p-4','Rosa Field','rosa@example.test','lead','{}'),('p-5','Rosa Field',NULL,'lead','{}')`,
    "INSERT INTO notes VALUES('n-1','p-1','Called'),('n-2','p-2','Wren Halloway likes mornings'),('n-3','p-3','Tamsin wants a quote')"].map(sql=>db.prepare(sql)));
  await bucket.put('letters/wren','Dear Wren Halloway');
  const older=await bundle(service);
  const since=["UPDATE people SET stage='won' WHERE id='p-4'",`UPDATE people SET data='{"optOut":true}' WHERE id='p-1'`,"INSERT INTO no_mail VALUES('rosa@example.test')","INSERT INTO withdrawals VALUES('w-1','p-4')"];
  await db.batch(since.map(sql=>db.prepare(sql)));
  const quiet=await bundle(service);
  // One of the two deleted has a namesake who stays.
  await db.batch([...["UPDATE people SET name='Former customer',email=NULL WHERE id='p-2'","UPDATE notes SET body='[removed]' WHERE id='n-2'","DELETE FROM notes WHERE id='n-3'","DELETE FROM people WHERE id IN ('p-3','p-5')"].map(sql=>db.prepare(sql)),
    ...await service.redactionStatements(),...await service.invalidateTransfersStatements()]);
  const redacted=await bundle(service);
  await bucket.put('letters/wren','Dear customer');
  const rewritten=await bundle(service);
  const restore=async(later,interrupt)=>{
    const target=await database(t,ddl,policy),id=await stage(target.service,older),given={archiveHash:older.closing.archiveHash,laterJournal:laterFrom(later)};
    if(interrupt) {
      // The connection ends inside the pass that applies what the later backup knows; the same import goes on.
      let left=2;const lost=new Proxy(target.db,{get:(real,name)=>name==='batch'?list=>left--?real.batch(list):Promise.reject(Error('connection ended')):typeof real[name]==='function'?real[name].bind(real):real[name]});
      await assert.rejects((await createPortability({db:lost,buckets:{FILES:target.bucket},policy})).imports.finalize(id,given),/connection ended/);
    }
    const done=await target.service.imports.finalize(id,given),read=async(columns,table)=>(await target.db.prepare(`SELECT ${columns} FROM ${table} ORDER BY 1`).raw());
    return {done,people:await read('id,name,stage,data','people'),notes:await read('id,body','notes'),stops:await read('address','no_mail')};
  };
  for(const interrupt of [false,true]) {
    const {done,people,notes,stops}=await restore(redacted,interrupt);
    assert.deepEqual(people,[['p-1','Asa Alder','lead','{"optOut":true}'],['p-2','Former customer','lead','{}'],['p-4','Rosa Field','lead','{}']]);
    assert.deepEqual([notes,stops],[[['n-1','Called'],['n-2','[removed]']],[['rosa@example.test']]]);
    assert.deepEqual(done.leftOut,{tables:[],files:0,anonymous:0,changed:[{name:'notes',records:1},{name:'people',records:1}],unsure:[{name:'notes',records:1},{name:'people',records:2}]});
    assert.deepEqual(done.laterStops,{carried:[{name:'no_mail',records:1},{name:'people',records:1}],notCarried:[{name:'withdrawals',records:1}]});
  }
  // A file written again without the person cannot be told from an ordinary change, so the older archive is refused.
  await assert.rejects(restore(rewritten),/later_file:FILES/);
  // Nobody was erased in between: every older record comes back, and the stops still hold.
  const {done,people,stops}=await restore(quiet);
  assert.deepEqual(people,[['p-1','Asa Alder','lead','{"optOut":true}'],['p-2','Wren Halloway','lead','{}'],['p-3','Tamsin Okonedo','won','{}'],['p-4','Rosa Field','lead','{}'],['p-5','Rosa Field','lead','{}']]);
  assert.deepEqual([done.leftOut,stops,done.laterStops.notCarried],[undefined,[['rosa@example.test']],[{name:'withdrawals',records:1}]]);
}
// An agent's access ended twice in between and records were deleted, but nobody was erased: they all come back, and the agent stays stopped.
async function verifyDeletionsReturnAfterAccessEnded(t) {
  const ddl=['CREATE TABLE people(id TEXT PRIMARY KEY,name TEXT)','CREATE TABLE agent_door_agents(id TEXT PRIMARY KEY,revoked INTEGER NOT NULL)'],policy={product:'fixture'};
  const source=await database(t,ddl,policy),{db,service}=source;
  await db.batch(["INSERT INTO people VALUES('p-1','Asa Alder'),('p-2','Tamsin Okonedo')","INSERT INTO agent_door_agents VALUES('a-1',0),('a-2',0)"].map(sql=>db.prepare(sql)));
  const older=await bundle(service);
  await db.batch([db.prepare("DELETE FROM people WHERE id='p-2'"),db.prepare("UPDATE people SET name='Overwritten' WHERE id='p-1'")]);
  for(const agent of ['a-1','a-2'])await db.batch([db.prepare('UPDATE agent_door_agents SET revoked=1 WHERE id=?').bind(agent),...await service.checkpointStatements()]);
  const later=await bundle(service),target=await database(t,ddl,policy),given={archiveHash:older.closing.archiveHash,laterJournal:laterFrom(later)};
  const done=await target.service.imports.finalize(await stage(target.service,older),given),read=sql=>target.db.prepare(sql).raw();
  assert.deepEqual([done.leftOut,await read('SELECT name FROM people ORDER BY id'),await read('SELECT id,revoked FROM agent_door_agents ORDER BY id')],
    [undefined,[['Asa Alder'],['Tamsin Okonedo']],[['a-1',1],['a-2',1]]]);
  // The restored store knows the checkpoint, so the older archive by itself is refused, as it is with a later journal alone.
  await target.db.batch(['people','agent_door_agents'].map(name=>target.db.prepare(`DELETE FROM ${name}`)));
  await assert.rejects(stage(target.service,older),/erasure_epoch/);
  const empty=await database(t,ddl,policy),{records:_rows,...journal}=given.laterJournal;
  await assert.rejects(empty.service.imports.finalize(await stage(empty.service,older),{...given,laterJournal:journal}),/erasure_epoch/);
}

for(const action of ['CASCADE','SET NULL','SET DEFAULT'])test('replacement refuses excluded destination dependents with '+action,async t=>{
  const ddl=['CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT)',
    `CREATE TABLE oa_sessions(id TEXT PRIMARY KEY,tenant TEXT REFERENCES tenants(id) ON DELETE ${action})`];
  const policy={product:'fixture',replaceableTables:['tenants']};
  const source=await database(t,ddl,policy),target=await database(t,ddl,policy);
  await source.db.prepare("INSERT INTO tenants VALUES('t','restored')").run();
  await target.db.prepare("INSERT INTO tenants VALUES('t','bootstrap')").run();
  await target.db.prepare("INSERT INTO oa_sessions VALUES('destination-session','t')").run();
  const archive=await bundle(source.service),id=await stage(target.service,archive);
  await assert.rejects(target.service.imports.finalize(id,{archiveHash:archive.closing.archiveHash}),/excluded_destination_dependents:oa_sessions:tenants/);
  assert.deepEqual((await target.db.prepare('SELECT * FROM oa_sessions').all()).results,[{id:'destination-session',tenant:'t'}]);
  assert.equal((await target.db.prepare('SELECT name FROM tenants').first()).name,'bootstrap');
  assert.equal((await target.service.imports.status(id)).phase,'staging');
});

test('excluded dependents added during staged validation are protected by the commit guard',async t=>{
  const ddl=['CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT)',
    'CREATE TABLE oa_sessions(id TEXT PRIMARY KEY,tenant TEXT REFERENCES tenants(id) ON DELETE CASCADE)'];
  const policy={product:'fixture',replaceableTables:['tenants']},source=await database(t,ddl,policy),target=await database(t,ddl,policy);
  await source.db.prepare("INSERT INTO tenants VALUES('t','restored')").run();
  await target.db.prepare("INSERT INTO tenants VALUES('t','bootstrap')").run();
  const service=await createPortability({db:target.db,policy:{...policy,validateStaged:async()=>{
    await target.db.prepare("INSERT INTO oa_sessions VALUES('late-session','t')").run();return true;
  }}});
  const archive=await bundle(source.service),id=await stage(service,archive);
  await assert.rejects(service.imports.finalize(id,{archiveHash:archive.closing.archiveHash}),/CHECK constraint/);
  assert.deepEqual((await target.db.prepare('SELECT * FROM oa_sessions').all()).results,[{id:'late-session',tenant:'t'}]);
  assert.equal((await target.db.prepare('SELECT name FROM tenants').first()).name,'bootstrap');
  assert.equal((await service.imports.status(id)).phase,'staging');
});

test('restore replaces installer rows while protecting owner changes, and a large erasure fits a hosted request',async t=>{
  const ddl=['CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT)',
    'CREATE TABLE oa_sessions(id TEXT PRIMARY KEY,tenant TEXT REFERENCES tenants(id) ON DELETE CASCADE)'];
  const policy={product:'fixture'},source=await database(t,ddl,policy);
  const empty=await bundle(source.service);
  await source.db.prepare("INSERT INTO tenants VALUES('t','restored')").run();
  const archive=await bundle(source.service);
  const workerFor=(DB,name='bootstrap')=>withFirstRun({fetch(){return new Response('ok');}},{
    content:{name},
    async apply({DB},content){await DB.prepare("INSERT INTO tenants VALUES('t',?)").bind(content.name).run();},
  }).fetch(new Request('https://fixture.test'),{DB});
  // Restore before the first request. A deleted tenant must stay deleted
  // even after erasure clears the transfer history and setup answers change.
  const fresh=await database(t,ddl,policy);
  await fresh.service.imports.finalize(await stage(fresh.service,empty),{archiveHash:empty.closing.archiveHash});
  await workerFor(fresh.db);
  assert.equal(await fresh.db.prepare('SELECT name FROM tenants').first(),null);
  await fresh.db.batch(await fresh.service.invalidateTransfersStatements());
  await workerFor(fresh.db,'new answers');
  assert.equal(await fresh.db.prepare('SELECT name FROM tenants').first(),null);
  const target=await database(t,ddl,policy), edited=await database(t,ddl,policy);
  for(const {db} of [target,edited]) await workerFor(db);
  await requireEmptyTables({db:target.db,policy});
  const id=await stage(target.service,archive);
  assert.equal((await target.service.imports.finalize(id,{archiveHash:archive.closing.archiveHash})).phase,'complete');
  assert.equal((await target.db.prepare('SELECT name FROM tenants').first()).name,'restored');
  await assert.rejects(requireEmptyTables({db:target.db,policy}),/target_not_empty:tenants/);
  const lateEdit=await createPortability({db:edited.db,policy:{...policy,validateStaged:async()=>{
    await edited.db.prepare("UPDATE tenants SET name='owner edition' WHERE id='t'").run();
  }}});
  const refused=await stage(lateEdit,archive);
  await assert.rejects(lateEdit.imports.finalize(refused,{archiveHash:archive.closing.archiveHash}),/target_not_empty:tenants/);
  await assert.rejects(requireEmptyTables({db:edited.db,policy}),/target_not_empty:tenants/);
  assert.equal((await lateEdit.imports.status(refused)).phase,'staging');
  assert.equal((await edited.db.prepare('SELECT name FROM tenants').first()).name,'owner edition');
  await verifyBackupFromBeforeAnErasure(t);
  await verifyRedactionsAndStopsSinceABackup(t);
  await verifyDeletionsReturnAfterAccessEnded(t);
  await verifyFirstRunStarter(t);
  await verifyMailRestore(t);
  await verifyErasureWithinHostedLimit();
});

test('transitive cascades cannot remove excluded auth rows through replaceable children',async t=>{
  const ddl=['CREATE TABLE tenants(id TEXT PRIMARY KEY)',
    'CREATE TABLE links(id TEXT PRIMARY KEY,tenant TEXT REFERENCES tenants(id) ON DELETE CASCADE)',
    'CREATE TABLE oa_sessions(id TEXT PRIMARY KEY,link TEXT REFERENCES links(id) ON DELETE CASCADE)'];
  const policy={product:'fixture',replaceableTables:['tenants','links']},source=await database(t,ddl,policy),target=await database(t,ddl,policy);
  for(const f of [source,target])await f.db.batch(["INSERT INTO tenants VALUES('t')","INSERT INTO links VALUES('l','t')"].map(sql=>f.db.prepare(sql)));
  await target.db.prepare("INSERT INTO oa_sessions VALUES('session','l')").run();
  const archive=await bundle(source.service),id=await stage(target.service,archive);
  await assert.rejects(target.service.imports.finalize(id,{archiveHash:archive.closing.archiveHash}),/excluded_destination_dependents:oa_sessions:links/);
  assert.deepEqual((await target.db.prepare('SELECT * FROM oa_sessions').all()).results,[{id:'session',link:'l'}]);
});

test('compatible NO ACTION auth dependents survive replacing their parent',async t=>{
  const ddl=['CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT)',
    'CREATE TABLE oa_sessions(id TEXT PRIMARY KEY,tenant TEXT REFERENCES tenants(id) ON DELETE NO ACTION)'];
  const policy={product:'fixture',replaceableTables:['tenants']},source=await database(t,ddl,policy),target=await database(t,ddl,policy);
  await source.db.prepare("INSERT INTO tenants VALUES('t','restored')").run();await target.db.prepare("INSERT INTO tenants VALUES('t','bootstrap')").run();
  await target.db.prepare("INSERT INTO oa_sessions VALUES('session','t')").run();
  const archive=await bundle(source.service),id=await stage(target.service,archive);
  assert.equal((await target.service.imports.finalize(id,{archiveHash:archive.closing.archiveHash})).phase,'complete');
  assert.deepEqual((await target.db.prepare('SELECT * FROM oa_sessions').all()).results,[{id:'session',tenant:'t'}]);
  assert.equal((await target.db.prepare('SELECT name FROM tenants').first()).name,'restored');
});
