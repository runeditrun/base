import { unbase64 } from './hash.mjs';

// A redaction checkpoint says that rows were blanked or removed, never which.
// The two archives' own rows answer that: a detail that is in the older row and
// not in the later one is what a redaction takes away. An ordinary edit can take
// a detail away as well (a corrected phone number), and the archives cannot tell
// the two apart, so both count here: the erased person comes first.

/** Every text a cell holds, through JSON kept as text and through blobs. */
export function* leaves(value,depth=0) {
  if(typeof value==='string') {
    const parsed=depth<8?structure(value):undefined;
    if(parsed!==undefined)yield* leaves(parsed,depth+1);
    else if(value)yield value;
  }else if(value && typeof value==='object') {
    if(typeof value.blob==='string' && Object.keys(value).length===1){yield* leaves(new TextDecoder().decode(unbase64(value.blob)),depth+1);return;}
    for(const [key,entry] of Object.entries(value)){if(key.includes('@'))yield key;yield* leaves(entry,depth+1);}
  }
}
function structure(value) {
  if(/^\s*[[{]/.test(value))try{return JSON.parse(value);}catch{/* plain text */}
}
export const folded=text=>text.normalize('NFC').toLowerCase().trim();
export const date=/^\d{4}-\d\d-\d\d([t ][\d:.]+(z|[+-]\d\d:?\d\d)?)?$/;
// Long texts are compared by their length and both ends, so a store of large documents stays readable here.
const clipped=text=>text.length<=4000?text:text.length+':'+text.slice(0,2000)+text.slice(-2000);
/** The form in which a text is looked up in the other archive. */
export const asKnown=text=>clipped(folded(text));

// Text that says nothing about a person: dates, short numbers, and ids and digests made by a program.
const digits=text=>(text.match(/\d/g)??[]).length;
const generated=/^(?=.*\d)(?!\d+$)(?:[a-z]{1,16}[_:-])*(?:[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}|[0-9a-f]{16,}|[0-9a-hjkmnp-tv-z]{26})$/i;
const impersonal=text=>date.test(folded(text)) || generated.test(text) || /^[\d.,:+\s-]*$/.test(text) && digits(text)<7 || !/[\p{L}\p{N}]/u.test(text);
/** A word a program writes, such as a status, or a handle. Only its use in other rows tells which. */
export const codeWord=text=>/^[a-z][a-z0-9]*(?:[_.:-][a-z0-9]+)*$/.test(text) && text.length<=32;
/** A key other rows refer to, unless it is itself an address, a number to call or a name. */
export const plainKey=value=>typeof value==='string' && !/[@\s]/.test(value) && !/^\+?[\d().-]{7,}$/.test(value);
/** The same, for a row that is gone: a key of letters alone can be a handle. */
export const numberedKey=value=>plainKey(value) && /\d/.test(value);

const blank=value=>value===null || value===undefined || value==='' || typeof value==='object' && !Object.keys(value).length;
/** A cell, or a part of the JSON in it, that was filled in and no longer is. */
export function emptied(before,after) {
  if(typeof before==='string')before=structure(before)??before;
  if(typeof after==='string')after=structure(after)??after;
  if(blank(before))return false;
  if(blank(after) || after===0 && typeof before==='number' && Math.abs(before)>=1e6)return true;
  if(typeof before!=='object' || typeof after!=='object')return false;
  if(Array.isArray(before)!==Array.isArray(after))return true;
  if(Array.isArray(before))return after.length<before.length || before.some((entry,i)=>emptied(entry,after[i]));
  return Object.keys(before).some(key=>emptied(before[key],after[key]));
}
/** The texts of the older row that the later one no longer holds, by the column they were in. */
export function lost(before,after) {
  const held=new Set(),texts=[];
  for(const text of leaves(after)){const value=folded(text);held.add(value);if(value.length>=16)texts.push(value);}
  const gone=[];
  for(const [column,cell] of Object.entries(before))for(const text of leaves(cell)) {
    const value=folded(text);
    // A text that was only added to is still there.
    if(!held.has(value) && !(value.length>=16 && texts.some(other=>other.includes(value))) && !impersonal(text))gone.push({column,text});
  }
  return gone;
}
/** The texts of a row that could name a person, by column and without its own key. */
export function* details(row,key) {
  for(const [column,cell] of Object.entries(row))for(const text of leaves(cell))
    if(!impersonal(text) && !(key.includes(column) && numberedKey(text)))yield {column,text};
}
/** Whether a redaction happened between the two archives. Each fenced row and each checkpoint advances the epoch by one. */
export function redactedBetween(manifest,later,checkpoint) {
  if(!later.journal.includes(checkpoint))return false;
  const own=new Set(manifest.journal);
  return !own.has(checkpoint) || later.epoch-manifest.epoch!==later.journal.filter(hash=>!own.has(hash)).length;
}
