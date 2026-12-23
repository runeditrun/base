import { insist } from './storage.mjs';
import { canonicalJson } from './hash.mjs';

// Who may be written to is the later archive's to say: a stop heard after the
// older backup must hold after it is restored. A policy names its tables under
// contactStops, by what a row in the table means:
//   'stopped'  a row says "do not write": later rows are added or renewed, none is dropped;
//   'allowed'  a row says "may write": the table comes back as the later archive has it;
//   [columns]  the answer is in these columns of a row both archives have. 'data.optOut'
//              is the field optOut of the JSON object in the column data.
/** Base's own: the owner's lasting yes and its end, the agents and whether their access was ended, their pause and rules, the Business link and the import door. */
const own={agent_door_standing_approvals:'allowed',agent_door_state:'allowed',agent_door_agents:'stopped',bs_settings:'allowed',ik_door_settings:'allowed',ik_door_revoked_keys:'stopped'};
const names=value=>Array.isArray(value) && value.length>0 && value.every(name=>typeof name==='string' && name) && new Set(value).size===value.length;

export function contactStopPolicy(input) {
  insist(input && typeof input==='object' && !Array.isArray(input),'invalid_policy_contactStops');
  for(const [table,rule] of Object.entries(input))insist(table && (rule==='stopped' || rule==='allowed' || names(rule)),'invalid_policy_contactStops:'+table);
  return Object.freeze(Object.assign(Object.create(null),input));
}
/** Every table and column a policy names exists and travels. */
export function checkContactStops(config,tables) {
  for(const [name,rule] of Object.entries(config.contactStops)) {
    const table=tables.find(entry=>entry.name===name);insist(table,'contact_stops_table_missing:'+name);
    if(Array.isArray(rule))for(const key of rule) {
      const {column:named}=fieldOf(table,key),column=table.columns.find(entry=>entry.name===named);
      insist(column && !column.pk && !column.generated && !config.secretColumns[name]?.includes(named),'contact_stops_column:'+name+':'+key);
    }
  }
}
/** A declared name as its column and the path inside that column's JSON. */
function fieldOf(table,name) {
  if(table.columns.some(column=>column.name===name))return {column:name,path:[]};
  const [column,...path]=name.split('.');return {column,path};
}
const object=value=>value && typeof value==='object' && !Array.isArray(value);
function parsed(cell){if(typeof cell==='string')try{const value=JSON.parse(cell);return object(value)?value:undefined;}catch{/* plain text */}}
const answer=(row,{column,path})=>path.length?path.reduce((value,key)=>object(value)?value[key]:undefined,parsed(row[column])):row[column];
const same=(a,b)=>canonicalJson(a??null)===canonicalJson(b??null);
/** The cells of the older row that take the later answers of the declared columns. */
export function laterAnswers(table,names,older,later) {
  const cells=Object.create(null);
  for(const name of names) {
    const field=fieldOf(table,name),{column,path}=field;if(!Object.hasOwn(later,column))continue;
    const said=answer(later,field);if(same(said,answer(older,field)))continue;
    if(!path.length){cells[column]=said;continue;}
    const now=cells[column]??older[column],value=now===null || now===''?{}:parsed(now);
    // Text that is no JSON object has no such field: the later cell answers whole.
    if(!value){cells[column]=later[column];continue;}
    let place=value;
    for(const key of path.slice(0,-1)){if(!object(place[key]))place[key]={};place=place[key];}
    if(said===undefined)delete place[path.at(-1)];else place[path.at(-1)]=said;
    cells[column]=JSON.stringify(value);
  }
  return cells;
}
/** Whether the later row answers in a column this archive's older schema lacks. */
export const answersElsewhere=(table,names,later)=>names.some(name=>{const field=fieldOf(table,name);return !table.columns.some(entry=>entry.name===field.column) && !same(answer(later,field),null);});
export const contactStopRules=config=>({...own,...config.contactStops});

const word='(?:stop(?:s|ped)?|opt_?(?:ed_?)?(?:in|out)s?|(?:un)?subscri(?:be|bed|ber|bers|ption|ptions)|suppress(?:ed|ion|ions)?|consent(?:s|ed)?|permissions?|withdraw(?:n|al|als)?|revo(?:ked?|cation|cations)|declined?|refus(?:ed|al|als)|objections?|do_not_\\w+|dnc|no_contact|contactab(?:le|ility)|marketing|complain(?:ts?|ed)|bounce(?:s|d)?|grants?|blocked|(?:private|shared?|magic|access|portal|client|customer|review)_links?)';
const about=new RegExp(`(?:^|_)${word}(?:_|$)`),erasure=/(?:^|_)eras(?:ed|ures?)(?:_|$)/;
const no=/^(?:no|stopped|withdrawn|revoked|declined|refused|rejected|unsubscribed|suppressed|erased|opted[_ -]?out|do[_ -]not[_ -]\w+)$/i;
const snake=name=>name.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();
/** A table, column or JSON key that by its name records whether somebody may be written to. */
export const namesContactStop=name=>about.test(snake(name));
/** The same, or the mark of somebody erased: what the result names when it was not carried over. */
export const namesStopOrErasure=name=>namesContactStop(name) || erasure.test(snake(name));
function* keys(value,depth=0) {
  if(typeof value==='string') {
    if(depth<8 && /^\s*[[{]/.test(value)){let parsed;try{parsed=JSON.parse(value);}catch{return;}yield* keys(parsed,depth+1);}
  }else if(value && typeof value==='object')for(const [key,entry] of Object.entries(value)) {
    if(!Array.isArray(value))yield [key,JSON.stringify(entry)];
    yield* keys(entry,depth+1);
  }
}
/** Whether two forms of a row differ in a column or JSON key that names a stop or consent, or the later one now says no. */
export function contactStopChanged(before,after) {
  for(const [column,cell] of Object.entries(before)) {
    if(JSON.stringify(cell)===JSON.stringify(after[column]))continue;
    if(namesStopOrErasure(column) || typeof after[column]==='string' && no.test(after[column]))return true;
    const held=cell=>new Set([...keys(cell)].filter(([key,value])=>namesStopOrErasure(key) || isNo(value)).map(([key,value])=>key+' '+value)),was=held(cell),is=held(after[column]);
    if(was.size!==is.size || [...is].some(entry=>!was.has(entry)))return true;
  }
  return false;
}
const isNo=json=>no.test(json.replace(/^"|"$/g,''));
/** Whether a row only the later archive has is a stop, by its table's name or by a no in it. */
export const isContactStop=(table,row)=>namesStopOrErasure(table) || Object.values(row).some(cell=>typeof cell==='string' && (no.test(cell) || [...keys(cell)].some(([,value])=>isNo(value))));
