import { date, folded, leaves } from './redacted-rows.mjs';

const word=/[\p{L}\p{N}]+/gu,first=/[\p{L}\p{N}]/u;
// A name, an address, a number to call or an id points at one person; a single
// short word such as a status does so only while no other row uses it.
export const identifying=text=>text.includes('@') || text.length>=16 || (text.match(/\d/g)??[]).length>=6 || (text.match(word)??[]).length>1;

/** The values only the erased rows held, found again anywhere in a text at a word's start and end. */
export class ErasedValues {
  constructor(){this.values=new Map();this.starts=new Map();}
  add(value,id=false) {
    const text=folded(value);
    if(text.length>=3 && text.length<=4000 && !date.test(text) && !/^[\d.,-]{1,5}$/.test(text) && first.test(text))this.values.set(text,this.values.get(text)||id);
  }
  /** Still in use elsewhere, so not what an erasure removed. */
  known(value,{word:single=false}={}) {
    const text=folded(value);if(!this.values.has(text) || this.values.get(text))return;
    if(!single || !identifying(text))this.values.delete(text);
  }
  index() {
    for(const value of this.values.keys()) {
      const start=value.search(first),text=value.slice(start),token=text.match(word)[0];
      if(!this.starts.has(token))this.starts.set(token,[]);
      this.starts.get(token).push(text);
    }
  }
  inText(value) {
    if(!this.starts.size)return false;
    const text=folded(value);
    for(const found of text.matchAll(word))for(const candidate of this.starts.get(found[0])??[])
      if(text.startsWith(candidate,found.index) && !first.test(text[found.index+candidate.length]??''))return true;
    return false;
  }
  inRow(row){if(this.starts.size)for(const text of leaves(row))if(this.inText(text))return true;return false;}
}
