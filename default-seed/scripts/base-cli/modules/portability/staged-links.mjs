import { all, quote, insist } from './storage.mjs';
import { bindCell } from './catalogue.mjs';
import { copyRowid } from './copies.mjs';

// Rows from two archives stand side by side in the staged copies. A row must
// still find the row it belongs to, and no two rows may claim one unique value.

const primary=table=>table.columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>c.name);
/** The staged tables' foreign keys, each with the condition under which its row belongs to nothing. */
export async function stagedLinks(db,targets,copies) {
  const links=[];
  for(const table of targets)for(const parts of Map.groupBy(await all(db,`PRAGMA foreign_key_list(${quote(table.name)})`),link=>link.id).values()) {
    const parent=targets.find(t=>t.name.toLowerCase()===parts[0].table.toLowerCase());if(!parent)continue;
    const columns=parts.map(part=>part.from),to=parts.map((part,i)=>part.to??primary(parent)[i]);
    // The copies have no index: one set of the parents' keys keeps this to a single read of each.
    links.push({table,columns,clears:parts[0].on_delete==='SET NULL',
      orphan:`${columns.map(name=>`c.${quote(name)} IS NOT NULL`).join(' AND ')} AND (${columns.map(name=>'c.'+quote(name)).join(',')}) NOT IN (SELECT ${to.map(quote).join(',')} FROM ${quote(copies[parent.name])} WHERE ${to.map(name=>quote(name)+' IS NOT NULL').join(' AND ')})`});
  }
  return links;
}
/** A row taken from the later archive can belong to one the older archive never had: it keeps its older link then. */
export async function keepOlderLinks(db,links,copies,taken,write) {
  for(const {table,columns,orphan} of links) {
    const rows=taken.get(table.name),keys=primary(table);if(!rows || columns.some(name=>keys.includes(name)))continue;
    for(const {rowid} of await all(db,`SELECT c.${copyRowid(table)} AS rowid FROM ${quote(copies[table.name])} c WHERE ${orphan}`)) {
      const older=rows.get(rowid);
      if(older)await write.add([`UPDATE ${quote(copies[table.name])} SET ${columns.map(name=>quote(name)+'=?').join(',')} WHERE ${copyRowid(table)}=${rowid}`,...columns.map(name=>bindCell(older[name]))]);
    }
    await write.flush();
  }
}
/** Rows that belong to one that was left out go with it, as a deletion would take them. */
export async function leaveOutOrphans(db,links,copies,remove,write) {
  for(let changed=true;changed;) {
    changed=false;
    for(const {table,columns,clears,orphan} of links) {
      const copy=quote(copies[table.name]);
      if(clears){await db.prepare(`UPDATE ${copy} AS c SET ${columns.map(name=>quote(name)+'=NULL').join(',')} WHERE ${orphan}`).run();continue;}
      const rows=await all(db,`SELECT c.${copyRowid(table)} AS rowid FROM ${copy} c WHERE ${orphan}`);
      if(rows.length){await remove(table,rows.map(row=>row.rowid));await write.flush();changed=true;}
    }
  }
}
/** A later row can claim a unique value that an older row since deleted still has. That older row gives way; any other clash refuses. */
export async function settleClashes(db,tables,copies,deleted,remove,write) {
  for(const table of tables)for(const index of await all(db,`PRAGMA index_list(${quote(table.name)})`)) {
    if(!index.unique || index.partial)continue;
    const columns=(await all(db,`PRAGMA index_info(${quote(index.name)})`)).map(part=>part.name);
    if(columns.some(name=>name===null))continue;
    const copy=quote(copies[table.name]),list=columns.map(quote).join(','),given=columns.map(name=>quote(name)+' IS NOT NULL').join(' AND ');
    const clashing=()=>all(db,`SELECT ${copyRowid(table)} AS rowid FROM ${copy} WHERE ${given} AND (${list}) IN (SELECT ${list} FROM ${copy} WHERE ${given} GROUP BY ${list} HAVING COUNT(*)>1)`);
    const gone=(await clashing()).map(row=>row.rowid).filter(rowid=>deleted.get(table.name)?.has(rowid));
    if(gone.length){await remove(table,gone);await write.flush();}
    insist(!(await clashing()).length,'later_row_conflict:'+table.name,409);
  }
}
