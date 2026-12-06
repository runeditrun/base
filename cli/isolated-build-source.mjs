import { createHash } from 'node:crypto';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, realpath } from 'node:fs/promises';
import { verifySiteTree } from './isolated-build-tree.mjs';
import { withIsolatedGit } from './isolated-revision.mjs';

const MiB = 1024 * 1024;
export const maxSource = 96 * MiB;
const privateNames = new Set(['.git', '.rer', '.rer-home', '.seed', '.wrangler', '.ssh', '.aws', '.config', '.docker', '.gnupg', '.kube', '.npmrc', '.netrc', '.yarnrc', '.yarnrc.yml', '.git-credentials', '.pypirc', '.envrc', 'node_modules', 'dist', '.cache', 'exports']);
const privateFile = /^(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?|.*\.env|.*\.(?:pem|key|p12|pfx|sqlite|sqlite3|db|rer)|id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?|(?:credentials|secrets)(?:\.(?:json|yaml|yml|toml|txt))?)$/i;
const safePath = path => path.length <= 1024 && !/[\\\u0000-\u001f\u007f]/.test(path) &&
 path.split('/').every(part => part && part !== '.' && part !== '..' && part.length <= 255);
const selected = path => path.split('/').every(part => !privateNames.has(part.toLowerCase()) && !privateFile.test(part));

export async function committedBuildFiles(root, sha, signal, {site = false} = {}) {
 if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid committed source identity.');
 return withIsolatedGit(root, ({git,prefix}) => filesAtCommit(git,prefix,sha,signal,site));
}

async function filesAtCommit(git, prefix, sha, signal, site) {
 if (site && prefix) throw new Error('Isolated site builds require the root of the approved checkout.');
 const revision = await git(['rev-parse','--verify',sha + '^{tree}'], {signal,limit:128});
 const tree = revision.toString().trim();
 if (!/^[a-f0-9]{40}$/.test(tree) || (prefix && !safePath(prefix))) throw new Error('Invalid committed source location.');
 const listing = await git(['ls-tree',site ? '-rtlz' : '-rlz','--full-tree', prefix ? sha + ':' + prefix : tree], {signal,limit:8 * MiB});
 const lines = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(listing).split('\0').filter(Boolean);
 if (site) {
  const commit = await git(['cat-file','commit',sha], {signal,limit:8 * MiB});
  verifySiteTree({commit, sha, tree, lines});
 }
 const records = [], objects = new Map();
 let size = 0;
 for (const line of lines) {
  const tab = line.indexOf('\t'), path = line.slice(tab + 1);
  if (tab < 0 || !safePath(path)) throw new Error('Unsupported path in committed source.');
  if (!selected(path) || site && line.startsWith('040000 tree ')) continue;
  const match = /^(100644|100755) blob ([a-f0-9]{40})\s+(\d+)$/.exec(line.slice(0, tab));
  if (!match) throw new Error('The isolated build requires regular committed source files.');
  const [,mode,id,length] = match;
  size += Number(length);
  if (size > maxSource || Number(length) > 32 * MiB || records.length >= 20000)
   throw Object.assign(new Error(`Committed build inputs exceed the isolated build limits (${maxSource / MiB} MiB in total, 32 MiB per file, 20,000 files).`), {trustedAlternative:true});
  records.push({path,mode,id});
  objects.set(id, Number(length));
 }
 const ids = [...objects.keys()];
 const bytes = await git(['cat-file','--batch'], {signal,limit:maxSource + 2 * MiB,input:ids.join('\n') + '\n'});
 let offset = 0;
 const blobs = new Map();
 for (const id of ids) {
  const length = objects.get(id), header = Buffer.from(id + ' blob ' + length + '\n');
  if (!bytes.subarray(offset, offset + header.length).equals(header)) throw new Error('Invalid Git blob response.');
  offset += header.length;
  const blob = bytes.subarray(offset, offset + length);
  if (blob.length !== length || bytes[offset + length] !== 10 ||
   createHash('sha1').update('blob ' + length + '\0').update(blob).digest('hex') !== id) throw new Error('Git blob identity mismatch.');
  blobs.set(id, blob.toString('base64')); offset += length + 1;
 }
 if (offset !== bytes.length) throw new Error('Unexpected Git blob response.');
 return {tree, files: records.map(({path,mode,id}) => ({path, executable:mode === '100755', data:blobs.get(id)}))};
}

// Resolve imports from the installed, trusted CLI. Project modules are loaded only by the driver inside its offline container.
export async function trustedBuildFiles({site = false} = {}) {
 const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
 const files = new Map();
 async function visit(path) {
  if (files.has(path)) return;
  const target = resolve(root,path);
  if (!safePath(path) || (await realpath(target)) !== target) throw new Error('Invalid isolated driver module.');
  const data = await readFile(target);
  files.set(path, {path,data:data.toString('base64')});
  if (!path.endsWith('.mjs')) return;
  const imports = data.toString().matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"](\.{1,2}\/[^'"]+)['"]/g);
  for (const [,specifier] of imports) await visit(relative(root, resolve(dirname(target),specifier)));
 }
 await visit(site ? 'cli/isolated-site-prepare.mjs' : 'cli/isolated-build-prepare.mjs');
 return [...files.values()];
}

// What the isolated build would take from HEAD, measured from Git metadata alone (no blob is read). `dropped` names the
// first committed folder the build leaves out because its name reads like a secret file (credentials, secrets, ...).
export async function committedSourceSize(root, signal) {
 return withIsolatedGit(root, async ({git,prefix,sha}) => {
  const listing = await git(['ls-tree','-rlz','--full-tree', prefix ? sha + ':' + prefix : sha], {signal,limit:8 * MiB});
  let bytes = 0, files = 0, largest = 0, dropped;
  for (const line of new TextDecoder().decode(listing).split('\0').filter(Boolean)) {
   const tab = line.indexOf('\t'), length = /^(?:100644|100755) blob [a-f0-9]{40}\s+(\d+)$/.exec(line.slice(0, tab))?.[1];
   const path = line.slice(tab + 1), parts = path.split('/');
   if (tab >= 0 && !dropped) {
    const folder = parts.slice(0, -1).findIndex(part => privateFile.test(part));
    if (folder >= 0 && parts.slice(0, folder).every(part => !privateNames.has(part.toLowerCase()))) dropped = parts.slice(0, folder + 1).join('/');
   }
   if (tab < 0 || length === undefined || !selected(path)) continue;
   bytes += Number(length); files++; largest = Math.max(largest, Number(length));
  }
  return {bytes, fits: bytes <= maxSource && largest <= 32 * MiB && files < 20000, dropped};
 });
}
