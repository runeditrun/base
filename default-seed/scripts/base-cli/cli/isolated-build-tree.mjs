// ls-tree -rtl includes every directory entry and each tree's immediate children
// in object order. Verify that very listing before selecting files from it.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';

const mismatch = () => new Error('Committed site source identity mismatch.');
const objectId = (type, bytes) => createHash('sha1').update(type + ' ' + bytes.length + '\0').update(bytes).digest('hex');

export function verifySiteTree({commit, sha, tree, lines}) {
 if (objectId('commit', commit) !== sha || !commit.subarray(0, 46).equals(Buffer.from('tree ' + tree + '\n'))) throw mismatch();
 const trees = new Map([['.', {id:tree, entries:[]}]]);
 for (const line of lines) {
  const match = /^(040000 tree|(?:100644|100755|120000) blob|160000 commit) ([a-f0-9]{40})\s+(?:\d+|-)\t(.+)$/u.exec(line);
  if (!match) throw mismatch();
  const [, kind, id, path] = match;
  const parent = trees.get(posix.dirname(path));
  if (!parent) throw mismatch();
  const mode = kind.split(' ')[0].replace(/^0/, '');
  parent.entries.push(Buffer.from(mode + ' ' + posix.basename(path) + '\0'), Buffer.from(id, 'hex'));
  if (kind === '040000 tree') {
   if (trees.has(path)) throw mismatch();
   trees.set(path, {id, entries:[]});
  }
 }
 for (const {id, entries} of trees.values()) if (objectId('tree', Buffer.concat(entries)) !== id) throw mismatch();
}
