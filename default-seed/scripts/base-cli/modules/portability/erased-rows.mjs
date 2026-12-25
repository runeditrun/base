import { all, statement, quote, insist, save } from './storage.mjs';
import { bindCell, writableColumns } from './catalogue.mjs';
import { canonicalJson } from './hash.mjs';
import { copyRowid, sidecar } from './copies.mjs';
import { compareArchives, digestOf, importErasures, importHistory, laterRows, secretsOf, shaped, staged } from './archive-comparison.mjs';
import { answersElsewhere, contactStopChanged, contactStopRules, isContactStop, laterAnswers, namesContactStop, namesStopOrErasure } from './contact-stops.mjs';
import { keepOlderLinks, leaveOutOrphans, settleClashes, stagedLinks } from './staged-links.mjs';

// An older archive still holds people erased after it was made. The later
// archive of the same installation says who: its journal names the deleted rows,
// and its own rows show what each erasure removed or replaced. Restoring the
// older one leaves the deleted rows out and takes the replaced ones over. After a
// redaction checkpoint, which names no row, a row that lost a detail counts as
// replaced, and a row that is gone with details of its own as deleted.

/** Records that an erasure happened, and who asked not to be written to. The older archive cannot know them. */
const registries=['rer_erasure_operations','bs_retired','agent_door_retired_refs','rer_stops'];
/** Statements in batches the local database accepts, in order. What was counted so far commits with them, so an interrupted pass goes on from there. */
function writer(db,row) {
  let pending=[],bytes=0;
  const flush=async()=>{if(pending.length)await db.batch([...pending,save(db,row)]);pending=[];bytes=0;};
  return {flush,async add(...queries){
    for(const [sql,...values] of queries){pending.push(statement(db,sql,...values));bytes+=canonicalJson(values.map(v=>v instanceof ArrayBuffer?v.byteLength:v)).length+values.reduce((n,v)=>n+(v instanceof ArrayBuffer?v.byteLength:0),0)+sql.length;}
    if(pending.length>=200 || bytes>4*1024*1024)await flush();
  }};
}
const tally=(list,name,records=1)=>{const entry=list.find(entry=>entry.name===name);if(entry)entry.records+=records;else list.push({name,records});};
const listed=list=>list.filter(entry=>entry.records>0).sort((a,b)=>a.name<b.name?-1:1);

export async function leaveOutErased(context,row,{hashes,later,tombstoneOf,erased,redacted}) {
  const {db,config}=context,{copies,targets}=row.metadata,manifest=row.metadata.manifest,rules=contactStopRules(config);
  const ruleOf=table=>registries.includes(table.name)?'stopped':rules[table.name];
  insist(!erased || !manifest.payloads.length,'erased_payload',409);
  const {tables,values,deleted,mine,jobs,matched,differs,replaced,retained,former,take,drop,importsErased,laterManifest,unchanged}=await compareArchives(context,row,{hashes,later,erased,redacted,ruleOf});
  if(unchanged)return;
  const whole=rule=>rule==='stopped' || rule==='allowed',wholeImports=table=>importsErased && importHistory(table.name);
  const leftOut={tables:[],files:0,anonymous:0,changed:[],unsure:[],...row.metadata.leftOut},stops={carried:row.metadata.laterStops?.carried??[],notCarried:[]};
  if(erased)row.metadata.leftOut=leftOut;
  row.metadata.laterStops=stops;
  // Written with the first change: the rows that say so are among those this pass adds.
  row.metadata.laterEvidence={importsErased,retained:[...retained]};
  // Of the registries, only one that names a stop tells a reader who may be written to.
  const told=table=>!registries.includes(table.name) || namesContactStop(table.name);
  const carried=(table,n=1)=>{if(told(table))tally(stops.carried,table.name,n);};
  const notCarried=table=>{if(told(table))tally(stops.notCarried,table.name);};
  // What becomes of each older row. One that is not in `review` or `unsure` comes back as it was.
  const review=new Map(),unsure=[],withdrawn=[],goneRows=new Map();
  for await(const {table,data,key,rowid} of staged(context,row)) {
    if(!mine.has(key))continue;
    const rule=ruleOf(table),gone=!matched.has(key),differ=differs.has(key),held=wholeImports(table) || values.inRow(data);
    const kind=held || replaced.has(key) || retained.has(table.name)?'erased':differ && whole(rule)?'stop':take.has(key)?'changed':differ && rule?'columns':undefined;
    if(kind)review.set(key,{table,rowid,kind,held:held || replaced.has(key),drop:drop.has(key),older:former.get(key)?.data});
    else if(gone && rule==='allowed')withdrawn.push({table,rowid});
    else if(drop.has(key))unsure.push({table,rowid});
    else {
      if(gone)goneRows.set(table.name,(goneRows.get(table.name)??new Set()).add(rowid));
      if(!rule && !importHistory(table.name) && (differ && former.get(key).stop || (gone || differ) && namesStopOrErasure(table.name)))notCarried(table);
    }
  }
  const write=writer(db,row),tail=new Map(),added=new Map(),taken=new Map(),touched=new Set();
  const reference=Object.fromEntries(Object.entries(config.buckets).filter(([,spec])=>spec.objectReferences).map(([bucket,spec])=>[spec.objectReferences.table,{bucket,column:spec.objectReferences.keyColumn}]));
  const objectKeys=new Set(manifest.objects.map(o=>canonicalJson([o.bucket,o.key])));
  const restorable=(table,data)=>{const ref=reference[table.name];return !ref || data[ref.column]===null || data[ref.column]===undefined || objectKeys.has(canonicalJson([ref.bucket,data[ref.column]]));};
  const cells=(table,data)=>writableColumns(table).map(c=>secretsOf(config,table).includes(c.name)?null:bindCell(data[c.name]));
  const update=(table,rowid,columns,values)=>[`UPDATE ${quote(copies[table.name])} SET ${columns.map(name=>quote(name)+'=?').join(',')} WHERE ${copyRowid(table)}=${rowid}`,...values];
  const takeOver=async(entry,data,key,item)=>{
    const {table,rowid,older,kind}=entry,rule=ruleOf(table);
    // A file that came later is not in this archive: the row keeps the one it had.
    if(older && !restorable(table,data))data[reference[table.name].column]=older[reference[table.name].column];
    if(!restorable(table,data))return;
    review.delete(key);
    if(await digestOf(data)===mine.get(key))return;
    if(kind==='changed')tally(leftOut.changed,table.name);
    if(kind==='erased' && !importHistory(table.name))leftOut.anonymous++;
    if(kind==='stop' || kind==='changed' && Array.isArray(rule) && Object.keys(laterAnswers(table,rule,older,data)).length)carried(table);
    if(older && kind!=='erased')taken.set(table.name,(taken.get(table.name)??new Map()).set(rowid,older));
    touched.add(table);
    await write.add(update(table,rowid,writableColumns(table).map(c=>c.name),cells(table,data)),
      [`UPDATE ${quote(sidecar(copies[table.name]))} SET rer_portability_tombstone=? WHERE rer_portability_copy_rowid=${rowid}`,await tombstoneOf(table,item)]);
  };
  const takeColumns=async({table,rowid,older},data,key)=>{
    review.delete(key);
    const answers=laterAnswers(table,ruleOf(table),older,data),columns=Object.keys(answers);
    if(contactStopChanged({...older,...answers},data))notCarried(table);
    if(!columns.length)return;
    carried(table);taken.set(table.name,(taken.get(table.name)??new Map()).set(rowid,older));touched.add(table);
    await write.add(update(table,rowid,columns,columns.map(name=>bindCell(answers[name]))));
  };
  const addRow=async(table,data,item,tombstone)=>{
    const copy=copies[table.name];
    if(!tail.has(copy)) {
      const [last]=await all(db,`SELECT COALESCE(MAX(rer_portability_row_order),-1) AS position,COALESCE(MAX(rer_portability_copy_rowid),0) AS rowid FROM ${quote(sidecar(copy))}`);
      tail.set(copy,last);
    }
    const last=tail.get(copy);last.position++;last.rowid++;touched.add(table);
    if(whole(ruleOf(table))){carried(table);added.set(table.name,(added.get(table.name)??new Set()).add(last.rowid));}
    await write.add([`INSERT INTO ${quote(copy)} (${copyRowid(table)},${writableColumns(table).map(c=>quote(c.name)).join(',')}) VALUES(${last.rowid}${',?'.repeat(writableColumns(table).length)})`,...cells(table,data)],
      [`INSERT INTO ${quote(sidecar(copy))} VALUES(?,?,?,?)`,last.position,last.rowid,item.rowid??null,tombstone]);
  };
  // A replaced row's older form shows what was erased in other rows, so it is taken over after them.
  const evidence=key=>Boolean(former.get(key)?.texts);
  for await(const {table,item,key} of laterRows(later,tables)) {
    if(evidence(key))continue;
    const entry=review.get(key),data=shaped(config,table,item),rule=ruleOf(table);
    if(Array.isArray(rule) && mine.has(key) && answersElsewhere(table,rule,item.row))notCarried(table);
    if(entry){if(data)await (entry.kind==='columns'?takeColumns(entry,data,key):takeOver(entry,data,key,item));continue;}
    if(mine.has(key))continue;
    // Import history is one linked record per job: a rewritten job comes over whole.
    if(whole(rule) || wholeImports(table) && (importErasures.includes(table.name) || jobs.has(item.row.job_id))) {
      const tombstone=await tombstoneOf(table,item);
      if(data && restorable(table,data) && !hashes.has(tombstone))await addRow(table,data,item,tombstone);
      else if(whole(rule))notCarried(table);
    }else if(!importHistory(table.name) && isContactStop(table.name,item.row))notCarried(table);
  }
  const removing=count=>async(table,rowids)=>{
    for(const rowid of rowids) {
      if(added.get(table.name)?.has(rowid)){carried(table,-1);notCarried(table);}else count(table);
      await write.add([`DELETE FROM ${quote(copies[table.name])} WHERE ${copyRowid(table)}=${rowid}`],[`DELETE FROM ${quote(sidecar(copies[table.name]))} WHERE rer_portability_copy_rowid=${rowid}`]);
    }
  };
  // With nobody erased, only what belonged to a consent since withdrawn goes.
  const removeErased=removing(table=>{if(!erased)carried(table);else if(!importHistory(table.name))tally(leftOut.tables,table.name);}),removeUnsure=removing(table=>tally(leftOut.unsure,table.name));
  const removeWithdrawn=removing(table=>carried(table));
  for(const {table,rowid} of withdrawn)await removeWithdrawn(table,[rowid]);
  // What is left in `review` has no later form this archive can take.
  const settle=async last=>{
    for(const [key,entry] of review)if(evidence(key)===last) {
      if(entry.held)await removeErased(entry.table,[entry.rowid]);
      else if(entry.drop || entry.kind==='changed')unsure.push(entry);
      else if(entry.kind!=='erased')notCarried(entry.table);
    }
    await write.flush();
  };
  await settle(false);
  // The rows that show what was erased go last: an interrupted pass can still read them.
  if([...review.keys()].some(evidence))for await(const {table,item,key} of laterRows(later,tables)) {
    const entry=evidence(key) && review.get(key),data=entry && shaped(config,table,item);
    if(data)await takeOver(entry,data,key,item);
  }
  await settle(true);
  for(const {table,rowid} of deleted)await removeErased(table,[rowid]);
  await write.flush();
  const links=await stagedLinks(db,targets,copies);
  await keepOlderLinks(db,links,copies,taken,write);
  await leaveOutOrphans(db,links,copies,removeErased,write);
  if(unsure.length) {
    for(const {table,rowid} of unsure)await removeUnsure(table,[rowid]);
    await write.flush();
    await leaveOutOrphans(db,links,copies,removeUnsure,write);
  }
  // A stop recorded anew under another key replaces the older one; any other row that gives way is told.
  await settleClashes(db,touched,copies,goneRows,erased?removeUnsure:removing(table=>{if(!whole(ruleOf(table)))notCarried(table);}),write);
  const counts=await db.batch(targets.flatMap(table=>{const meta=quote(sidecar(copies[table.name])),ordered=quote(sidecar(copies[table.name])+'_kept');
    // Restoring counts on row positions without gaps.
    return [db.prepare(`CREATE TABLE ${ordered} AS SELECT ROW_NUMBER() OVER(ORDER BY rer_portability_row_order)-1 AS rer_portability_row_order,rer_portability_copy_rowid,rer_portability_source_rowid,rer_portability_tombstone FROM ${meta}`),
      db.prepare(`DROP TABLE ${meta}`),db.prepare(`ALTER TABLE ${ordered} RENAME TO ${meta}`),db.prepare(`SELECT COUNT(*) AS n FROM ${meta}`)];}));
  row.metadata.stagedCounts=Object.fromEntries(targets.map((table,i)=>[table.name,counts[i*4+3].results[0].n]));
  delete row.metadata.safetyProgress;delete row.metadata.laterEvidence;
  row.metadata.laterRows=true;
  for(const list of ['carried','notCarried']){stops[list]=listed(stops[list]);if(!stops[list].length)delete stops[list];}
  if(!Object.keys(stops).length)delete row.metadata.laterStops;
  // A file goes when no row that stays names it, or when its key names the person.
  // Where no table names a bucket's files, one the later archive no longer has goes too after a redaction.
  const named=new Map(),still=new Set(laterManifest?.objects.map(o=>canonicalJson([o.bucket,o.key])));
  for(const [table,{bucket,column}] of Object.entries(reference))named.set(bucket,new Set((await all(db,`SELECT DISTINCT ${quote(column)} AS key FROM ${quote(copies[table])}`)).map(x=>x.key)));
  const files=manifest.objects.filter(o=>named.has(o.bucket)?!named.get(o.bucket).has(o.key):values.inText(o.key) || redacted && !still.has(canonicalJson([o.bucket,o.key]))).map(({bucket,key})=>({bucket,key}));
  row.metadata.leftOutObjects=files;
  if(erased) {
    leftOut.tables=listed(leftOut.tables);leftOut.files=files.length;
    for(const list of ['changed','unsure']){leftOut[list]=listed(leftOut[list]);if(!leftOut[list].length)delete leftOut[list];}
  }
  await save(db,row).run();
}
/** The archive's files without those that belonged to rows left out. */
export function restoredObjects(row) {
  const objects=row.metadata.manifest.objects;if(!row.metadata.leftOutObjects?.length)return objects;
  const left=new Set(row.metadata.leftOutObjects.map(o=>canonicalJson([o.bucket,o.key])));
  return objects.filter(o=>!left.has(canonicalJson([o.bucket,o.key])));
}
