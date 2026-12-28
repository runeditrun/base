import { insist } from './storage.mjs';
import { encodedRow, writableColumns } from './catalogue.mjs';
import { canonicalJson, sha256 } from './hash.mjs';
import { readCopy } from './copies.mjs';
import { ErasedValues, identifying } from './erased-values.mjs';
import { asKnown, codeWord, details, emptied, folded, leaves, lost, numberedKey, plainKey } from './redacted-rows.mjs';
import { contactStopChanged, isContactStop } from './contact-stops.mjs';

// Reads an older archive's staged rows beside a later archive of the same
// installation and says which of them an erasure deleted, replaced or may have
// changed. Nothing is written here.

/** An erased agent call gets a new key and keeps its decision. */
const identities={agent_door_calls:['decision_id']};
export const importHistory=name=>name.startsWith('ik_');
export const importErasures=['ik_d1_erased_sources','ik_d1_erased_targets','ik_d1_retirements'];
const mark=/"erasure_id"\s*:|\berased:[A-Za-z0-9-]{8,}/;
export const secretsOf=(config,table)=>config.secretColumns[table.name]??[];
const primary=table=>table.columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>c.name);
export const keyOf=(table,row,rowid)=>{
  const columns=identities[table.name]??primary(table);
  return table.name+' '+canonicalJson(columns.length?Object.fromEntries(columns.map(c=>[c,row[c]])):{rowid});
};
export const digestOf=async data=>(await sha256(canonicalJson(data))).slice(0,16);

export async function* staged(context,row) {
  for(const table of row.metadata.targets)for(let offset=0;;offset+=500) {
    const page=await readCopy(context.db,table,row.metadata.copies[table.name],offset,500,true);
    for(const {row:raw,meta} of page) {
      const data=encodedRow(table,raw,secretsOf(context.config,table));
      yield {table,data,key:keyOf(table,data,meta.rer_portability_source_rowid),rowid:meta.rer_portability_copy_rowid,tombstone:meta.rer_portability_tombstone};
    }
    if(page.length<500)break;
  }
}
async function laterManifestOf(later) {
  for await(const record of later.records())if(record.kind==='manifest')return record;
  insist(false,'later_journal');
}
export async function* laterRows(later,targets) {
  let manifest;
  for await(const record of later.records()) {
    if(record.kind==='manifest'){manifest=record;insist(manifest.sourceIdentity===later.sourceIdentity && manifest.epoch===later.epoch,'later_journal');}
    if(record.kind==='part')for(const item of record.items)if(item.kind==='row') {
      const table=targets.get(item.table);if(table)yield {table,item,key:keyOf(table,item.row,item.rowid)};
    }
  }
}
/** The later row in the shape this installation restores, or undefined when it no longer fits. */
export function shaped(config,table,item) {
  const row=Object.create(null);
  for(const column of writableColumns(table)) {
    if(secretsOf(config,table).includes(column.name))continue;
    if(!Object.hasOwn(item.row,column.name))return;
    row[column.name]=item.row[column.name];
  }
  return row;
}

/** `erased`: something was erased between the archives. `redacted`: some of it without a name in the journal. `ruleOf`: a table's contact stop rule. */
export async function compareArchives(context,row,{hashes,later,erased,redacted,ruleOf}) {
  const {config}=context,manifest=row.metadata.manifest;
  const tables=new Map(row.metadata.targets.map(t=>[t.name,t])),values=new ErasedValues(),deleted=[];
  const laterManifest=await laterManifestOf(later);
  insist(erased || laterManifest.exportedAt>=manifest.exportedAt,'later_journal');
  // A redaction can write a file again without the person, under the key it had. The older file still holds them.
  if(redacted) {
    const files=new Map(laterManifest.objects.map(o=>[canonicalJson([o.bucket,o.key]),o.sha256]));
    for(const {bucket,key,sha256:held} of manifest.objects)insist((files.get(canonicalJson([bucket,key]))??held)===held,'later_file:'+bucket,409);
  }
  // What the deleted rows held.
  if(erased)for await(const {table,data,rowid,tombstone} of staged(context,row))if(hashes.has(tombstone)) {
    deleted.push({table,rowid});
    const ids=primary(table);
    for(const [column,cell] of Object.entries(data))for(const text of leaves(cell))values.add(text,ids.length===1 && ids[0]===column && identifying(text));
  }
  // Less what other rows of either archive also hold.
  const mine=new Map(),jobs=new Set(),held=new Set();
  for await(const {table,data,key,tombstone} of staged(context,row)) {
    if(table.name==='rer_erasure_operations' || importErasures.includes(table.name))held.add(key);
    if(hashes.has(tombstone))continue;
    mine.set(key,await digestOf(data));
    if(table.name==='ik_jobs')jobs.add(data.id);
    if(!erased || importHistory(table.name))continue;
    const ids=primary(table);if(ids.length===1 && typeof data[ids[0]]==='string')values.known(data[ids[0]]);
    for(const text of leaves(data))values.known(text,{word:true});
  }
  // An interrupted pass left what it knew from rows it has added since.
  const before=row.metadata.laterEvidence,replaced=new Set(),retained=new Set(before?.retained),matched=new Set(),differs=new Set();
  let importsErased=before?.importsErased??false,news=false;
  for await(const {table,item,key} of laterRows(later,tables)) {
    if(mine.has(key)) {
      matched.add(key);const data=shaped(config,table,item);
      insist(data || !redacted,'later_columns:'+table.name,409);
      if(data && await digestOf(data)!==mine.get(key))differs.add(key);
    }else if(ruleOf(table) || isContactStop(table.name,item.row))news=true;
    if(!erased)continue;
    if(!importHistory(table.name))for(const text of leaves(item.row))values.known(text);
    if(importErasures.includes(table.name) && !held.has(key))importsErased=true;
    // An erasure that kept a row without its values names that row's table.
    if(table.name==='rer_erasure_operations' && !held.has(key))for(const entry of JSON.parse(item.row.retained??'[]'))retained.add(entry.table);
    if(Object.values(item.row).some(cell=>typeof cell==='string' && mark.test(cell)))replaced.add(key);
  }
  // The older form of every row that was replaced, differs or, after a redaction, is gone.
  const former=new Map(),candidates=new Set(),words=new Set(),goneIds=new Set();
  const spot=(table,column,text)=>table.name+'.'+column+' '+text;
  if(replaced.size || retained.size || differs.size || redacted)for await(const {table,data,key} of staged(context,row)) {
    if(!mine.has(key))continue;
    const marked=!importHistory(table.name) && (replaced.has(key) || retained.has(table.name)),gone=redacted && !matched.has(key);
    if(!marked && !gone && !differs.has(key))continue;
    const entry={table};former.set(key,entry);
    if(marked){entry.texts=[...leaves(data)].map(folded).filter(identifying);for(const text of entry.texts)candidates.add(asKnown(text));}
    if(gone) {
      entry.details=[...details(data,primary(table))];
      for(const {column,text} of entry.details)if(codeWord(text)){candidates.add(asKnown(text));words.add(spot(table,column,text));}
      const ids=primary(table);if(ids.length===1 && numberedKey(data[ids[0]]))goneIds.add(data[ids[0]]);
    }
    if(differs.has(key)) {
      entry.data=data;
      for(const [column,cell] of Object.entries(data))for(const text of leaves(cell)){candidates.add(asKnown(text));if(codeWord(text))words.add(spot(table,column,text));}
    }
  }
  const known=new Set(),laterIds=new Set(),laterWords=new Set();
  if(former.size)for await(const {table,item,key} of laterRows(later,tables)) {
    const entry=former.get(key);
    if(entry) {
      entry.kept=true;const data=entry.data && shaped(config,table,item);
      if(data){entry.lost=lost(entry.data,data);entry.emptied=Object.keys(data).some(column=>emptied(entry.data[column],data[column]));entry.stop=contactStopChanged(entry.data,data);}
    }
    if(importHistory(table.name))continue;
    for(const [column,cell] of Object.entries(item.row))for(const text of leaves(cell)) {
      const value=asKnown(text);if(!candidates.has(value))continue;
      known.add(value);
      if(codeWord(text) && words.has(spot(table,column,text)))laterWords.add(spot(table,column,text));
    }
    const ids=primary(table);if(ids.length===1 && plainKey(item.row[ids[0]]))laterIds.add(item.row[ids[0]]);
  }
  // `take`: lost a detail, so its later form counts. `drop`: gone with a detail, which a namesake may still hold.
  // Another row's key, and one word that other rows still use in that column, are nobody's details. Two such words can be a name.
  const personal=(table,texts)=>{
    const own=texts.filter(({text})=>!laterIds.has(text) && !goneIds.has(text)),spots=own.map(({column,text})=>spot(table,column,text));
    return own.some(({text},i)=>!codeWord(text) || !laterWords.has(spots[i])) || new Set(spots).size>1;
  };
  const take=new Set(),drop=new Set();
  for(const [key,entry] of former) {
    // A row kept without its values held some of them too: the older row's, less what is still in use.
    if(entry.texts && entry.kept)for(const text of entry.texts)if(!known.has(asKnown(text)))values.add(text);
    if(!redacted)continue;
    const changed=entry.data && (entry.emptied || personal(entry.table,entry.lost)),gone=entry.details && personal(entry.table,entry.details);
    if(!changed && !gone)continue;
    if(importHistory(entry.table.name))importsErased=true;
    else (changed?take:drop).add(key);
  }
  values.index();
  return {tables,values,deleted,mine,jobs,matched,differs,replaced,retained,former,take,drop,importsErased,laterManifest,unchanged:!erased && !news && !differs.size && matched.size===mine.size};
}
