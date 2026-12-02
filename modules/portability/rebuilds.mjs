import { tokens, identifier, folded } from './generated.mjs';
import { statementNames } from './migration-statements.mjs';

const word=(t,w)=>t && !t.quoted && folded(t.text)===w;
const name=t=>t && (t.quoted?t.text[0]!=="'":/^[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*$/.test(t.text))?folded(identifier(t)):undefined;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const lex=sql=>tokens(sql);
const rowidNames=['rowid','_rowid_','oid'];
function groups(list) {
  const result=[[]];let depth=0;
  for(const t of list) {
    if(t.text==='(')depth++;
    if(t.text===')')depth--;
    if(t.text===',' && !depth)result.push([]);else result.at(-1).push(t);
  }
  return result;
}
// A definition may change CHECKs, while every column declaration, other
// constraint, collation, default, generated expression and table option stays.
export function checkRebuild(before,after) {
  const shape=sql=>{
    const list=lex(sql),open=list.findIndex(t=>t.text==='(');let depth=0,close=-1;
    for(let i=open;i<list.length;i++){if(list[i].text==='(')depth++;if(list[i].text===')' && !--depth){close=i;break;}}
    if(open<0 || close<0)return;
    const declarations=groups(list.slice(open+1,close)).map(part=>{
      const kept=[];
      for(let i=0;i<part.length;i++) {
        if(word(part[i],'constraint') && word(part[i+2],'check')){i+=2;}
        if(word(part[i],'check') && part[i+1]?.text==='(') {
          let d=0;i++;
          do {if(part[i].text==='(')d++;if(part[i].text===')')d--;i++;}while(i<part.length && d);
          if(d)return ['unbounded'];
          i--;continue;
        }
        kept.push(part[i]);
      }
      return kept;
    }).filter(part=>part.length);
    return [...declarations.map(part=>part.map(normal)),list.slice(close+1).map(normal)];
  };
  const a=shape(before),b=shape(after);
  return a!==undefined && b!==undefined && same(a,b);
}
const normal=t=>t.quoted?(t.text[0]==="'"?t.text:folded(identifier(t))):folded(t.text);
function declaration(sql) {
  const list=lex(sql);
  if(!word(list[0],'create') || !word(list[1],'table') || !name(list[2]) || list[3]?.text!=='(')return;
  let depth=0,close=-1;
  for(let i=3;i<list.length;i++){if(list[i].text==='(')depth++;if(list[i].text===')' && !--depth){close=i;break;}}
  if(close<0)return;
  const columns=groups(list.slice(4,close)).filter(p=>!['constraint','primary','unique','check','foreign'].some(w=>word(p[0],w))).map(p=>name(p[0]));
  if(columns.some(c=>!c))return;
  return {name:name(list[2]),columns};
}
function select(list,columns) {
  if(!word(list[0],'select'))return;
  const from=list.findIndex(t=>word(t,'from'));
  if(from<0 || from!==list.length-2 || !name(list.at(-1)))return;
  const projection=groups(list.slice(1,from)).flatMap(part=>part.length===1 && part[0].text==='*'?columns.map(c=>({source:c,name:c})):
    part.length===1 && name(part[0])?[{source:name(part[0]),name:name(part[0])}]:
    part.length===3 && word(part[1],'as') && name(part[0]) && name(part[2])?[{source:name(part[0]),name:name(part[2])}]:[{source:undefined}]);
  if(projection.some(p=>!p.source))return;
  return {table:name(list.at(-1)),projection};
}
const drop=(sql,table)=>{const t=lex(sql);return t.length===3 && word(t[0],'drop') && word(t[1],'table') && name(t[2])===table;};
const renameTarget=sql=>{const t=lex(sql);if(t.length===6 && word(t[0],'alter') && word(t[1],'table') && name(t[2]) && word(t[3],'rename') && word(t[4],'to') && name(t[5]))return {from:name(t[2]),to:name(t[5])};};
function preservingInsert(insertSql,dest,src,target,table,starColumns,resolveSource) {
  const put=lex(insertSql);
  if(!word(put[0],'insert') || !word(put[1],'into') || name(put[2])!==dest)return false;
  let at=3,columns=target.columns;
  if(put[at]?.text==='('){const end=put.findIndex((t,i)=>i>at && t.text===')');if(end<0)return false;columns=groups(put.slice(at+1,end)).map(p=>p.length===1?name(p[0]):undefined);at=end+1;}
  const restored=select(put.slice(at),starColumns);
  if(!restored || restored.table!==src || restored.projection.length!==columns.length || new Set(columns).size!==columns.length)return false;
  const mapping=columns.map((column,i)=>({column,source:resolveSource(restored.projection[i].source)}));
  if(!target.columns.every(c=>mapping.some(m=>m.column===c && m.source===c)))return false;
  if(table.columns.length!==target.columns.length || !table.columns.every((c,i)=>folded(c.name)===target.columns[i]) || table.columns.some(c=>c.generated))return false;
  // Keyed tables carry their declared keys, not hidden physical rowids
  // (catalogue.mjs). A populated keyless table still requires an explicit
  // rowid round trip so archived rowids stay intact.
  if(table.count && !table.columns.some(c=>c.pk) && !mapping.some(m=>rowidNames.includes(m.column) && rowidNames.includes(m.source) && !target.columns.includes(m.column) && !target.columns.includes(m.source)))return false;
  if(mapping.some(m=>!m.source || (target.columns.includes(m.column)?m.source!==m.column:(!rowidNames.includes(m.column) || !rowidNames.includes(m.source) || target.columns.includes(m.source)))))return false;
  return true;
}
function copied(block,manifest) {
  const [copy,removed,created,insert,cleaned]=block.map(s=>s.sql),head=lex(copy),target=declaration(created);
  if(!target || !word(head[0],'create') || !word(head[1],'table') || !name(head[2]) || !word(head[3],'as'))return;
  const table=manifest.find(t=>folded(t.name)===target.name);
  if(!table)return;
  const temporary=name(head[2]),saved=select(head.slice(4),target.columns);
  if(!saved || saved.table!==target.name || temporary===target.name || !drop(removed,target.name) || !drop(cleaned,temporary))return;
  if(!preservingInsert(insert,target.name,temporary,target,table,saved.projection.map(p=>p.name),src=>saved.projection.find(p=>p.name===src)?.source))return;
  return {table,temporary,created,size:5};
}
// Standard SQLite four-statement rebuild: CREATE tmp / INSERT INTO tmp / DROP orig / ALTER tmp RENAME TO orig.
function swapped(block,manifest) {
  const [created,insert,removed,renamedSql]=block.map(s=>s.sql),target=declaration(created);
  if(!target)return;
  const temporary=target.name,moved=renameTarget(renamedSql);
  if(!moved || moved.from!==temporary || moved.to===temporary)return;
  const table=manifest.find(t=>folded(t.name)===moved.to);
  if(!table || !drop(removed,moved.to))return;
  if(!preservingInsert(insert,temporary,moved.to,target,table,target.columns,src=>src))return;
  return {table,temporary,created,size:4};
}
// Rename-first four-statement rebuild: ALTER orig RENAME TO tmp / CREATE orig / INSERT INTO orig / DROP tmp.
function renamed(block,manifest) {
  const [movedSql,created,insert,cleaned]=block.map(s=>s.sql),moved=renameTarget(movedSql),target=declaration(created);
  if(!moved || !target || moved.from!==target.name || moved.to===target.name || !drop(cleaned,moved.to))return;
  const table=manifest.find(t=>folded(t.name)===target.name);
  if(!table)return;
  if(!preservingInsert(insert,target.name,moved.to,target,table,target.columns,src=>src))return;
  return {table,temporary:moved.to,created,size:4,renamesOriginal:true};
}
// Tables named as the parent of any ON DELETE/UPDATE action (CASCADE, SET NULL,
// SET DEFAULT) in any CREATE TABLE or ALTER TABLE statement. Dropping a parent
// fires those actions on child rows (and even on a temporary copy that
// references the old table name); dropping a child fires none.
function actionParents(statements) {
  const parents=new Set();
  for(const sql of statements) {
    const list=lex(sql);
    if(!((word(list[0],'create') || word(list[0],'alter')) && (word(list[1],'table') || ((word(list[1],'temp') || word(list[1],'temporary')) && word(list[2],'table')))))continue;
    for(let i=2;i<list.length;i++) {
      if(!word(list[i],'references'))continue;
      const parent=name(list[i+1]);
      let j=i+2;
      if(list[j]?.text==='(') {
        let d=0;
        do {if(list[j].text==='(')d++;if(list[j].text===')')d--;j++;}while(j<list.length && d);
      }
      for(;j<list.length;j++) {
        if(list[j].text===',' || list[j].text===')')break;
        if(word(list[j],'on') && (word(list[j+1],'delete') || word(list[j+1],'update')) &&
          (word(list[j+2],'cascade') || (word(list[j+2],'set') && (word(list[j+3],'null') || word(list[j+3],'default'))))) {
          if(parent)parents.add(parent);
        }
        if(['constraint','primary','unique','check','foreign','references','not','null','default','collate','generated','as'].some(w=>word(list[j],w)) &&
          !(word(list[j],'not') && word(list[j+1],'deferrable')) &&
          !(word(list[j],'null') && word(list[j-1],'set')) &&
          !(word(list[j],'default') && word(list[j-1],'set')))break;
      }
    }
  }
  return parents;
}
// ALTER TABLE orig RENAME TO tmp rewrites incoming FKs, views and cross-table
// triggers to tmp. Admit rename-first rebuilds only when nothing else references orig.
function referencedForRename(statements,targetName) {
  for(const sql of statements) {
    const list=lex(sql);
    if((word(list[0],'create') || word(list[0],'alter')) && word(list[1],'table')) {
      for(let i=2;i<list.length;i++)if(word(list[i],'references') && name(list[i+1])===targetName)return true;
    }else if(word(list[0],'create') && (word(list[1],'view') || ((word(list[1],'temp') || word(list[1],'temporary')) && word(list[2],'view')))) {
      if(statementNames(sql).includes(targetName))return true;
    }else if(word(list[0],'create') && (word(list[1],'trigger') || ((word(list[1],'temp') || word(list[1],'temporary')) && word(list[2],'trigger')))) {
      const on=list.findIndex(t=>word(t,'on'));
      const onTable=on>=0?name(list[on+1]):undefined;
      if(onTable!==targetName && statementNames(sql).includes(targetName))return true;
    }
  }
  return false;
}
// Admit only a complete, local preserving rebuild sequence within one migration
// whose definition changes only CHECK constraints. A table that is only the
// child side of FK actions is admitted; any table named as the parent of an
// ON DELETE/UPDATE action stays refused. Statements outside the block still
// face the normal data classifier.
export function preservingRebuilds(later,manifest,known,statements) {
  const admitted=new Set(),tables=new Set(),parents=actionParents(statements),foldedKnown=known.map(folded);
  for(let i=0;i+3<later.length;i++) {
    const match=(i+4<later.length && later.slice(i,i+5).every(s=>s.migration===later[i].migration) && copied(later.slice(i,i+5),manifest))
      || (later.slice(i,i+4).every(s=>s.migration===later[i].migration) && (swapped(later.slice(i,i+4),manifest) || renamed(later.slice(i,i+4),manifest)));
    if(!match)continue;
    const block=later.slice(i,i+match.size),tableName=folded(match.table.name);
    if(foldedKnown.includes(match.temporary))continue;
    if(later.some(s=>!block.includes(s) && statementNames(s.sql).includes(match.temporary)))continue;
    if(parents.has(tableName))continue;
    if(match.renamesOriginal && referencedForRename(statements,tableName))continue;
    // CHECK-only changes are verified against the archived definition too;
    // dropping/changing a column never earns a definition exemption.
    if(!checkRebuild(match.table.sql,match.created))continue;
    block.forEach(s=>admitted.add(s));tables.add(tableName);i+=match.size-1;
  }
  return {admitted,tables};
}
