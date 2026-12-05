// Runs in the credential-free provisioning container. The registry host, URL grammar and pnpm
// digest belong to the installed CLI. No package contents are unpacked or executed here.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, writeFile, open } from 'node:fs/promises';
import { dirname } from 'node:path';

const pnpm = {name:'pnpm', version:'10.12.4', integrity:'sha512-Xqiw3u2U7WhpHJutTJVUknBcXuuKh++GvGLHSiawN7CP+VcPEIsuTb0d0akYb+qSXlJ/FBxkjoWvRWMQdGgBhA=='};
const input = [];
for await (const chunk of process.stdin) input.push(chunk);
const {packages, trusted, cached} = JSON.parse(Buffer.concat(input));
for (const {path,data} of trusted) {
 const target = '/trusted/' + path;
 await mkdir(dirname(target), {recursive:true});
 await writeFile(target, Buffer.from(data, 'base64'), {flag:'wx'});
}
const compatible = (list, value) => !list || (list.includes(value) || (list.every(item => item.startsWith('!')) && !list.includes('!' + value)));
const entries = [pnpm, ...packages.filter(item => compatible(item.cpu, process.arch) && compatible(item.os, 'linux') && compatible(item.libc, 'glibc'))];
const registry = new Map();
for (const {name,version,integrity} of entries) {
 if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) || !/^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(version) ||
  !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) throw new Error('Invalid public registry dependency.');
 const path = '/' + name + '/-/' + name.split('/').at(-1) + '-' + version + '.tgz';
 const hash = Buffer.from(integrity.slice(7), 'base64').toString('hex');
 if (registry.has(path) && registry.get(path) !== hash) throw new Error('Conflicting registry integrity.');
 registry.set(path,hash);
}
await mkdir('/trusted/tarballs');
let fetched = 0;
const queue = [...registry.entries()];
const completed = new Set();
async function* tarball(path, hash) {
 if (cached) {
  const file = await open('/cache/' + hash, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
   if (!(await file.stat()).isFile()) throw new Error('Expected a regular cached package tarball.');
   yield* file.createReadStream({autoClose:false});
  } finally { await file.close(); }
 } else {
  const response = await fetch('https://registry.npmjs.org' + path, {redirect:'error', signal:AbortSignal.timeout(120_000)});
  if (response.status !== 200) throw new Error('Locked public registry tarball unavailable.');
  yield* response.body;
 }
}

async function fetchPackages() {
 while (queue.length) {
  const [path,hash] = queue.pop();
  if (completed.has(hash)) continue;
  completed.add(hash);
  const file = await open('/trusted/tarballs/' + hash, 'wx');
  const verify = createHash('sha512'); let size = 0;
  try {
   for await (const chunk of tarball(path, hash)) {
    size += chunk.length; fetched += chunk.length;
    if (size > 128 * 1024 ** 2 || fetched > 1024 ** 3) throw new Error('Dependency download exceeds build limits.');
    verify.update(chunk); await file.writeFile(chunk);
   }
  } finally { await file.close(); }
  if (verify.digest('hex') !== hash) throw new Error('Locked registry tarball integrity mismatch.');
 }
}
await Promise.all(Array.from({length:6},fetchPackages));
await writeFile('/trusted/registry.json', JSON.stringify(Object.fromEntries(registry)), {flag:'wx'});
await writeFile('/trusted/pnpm-digest', Buffer.from(pnpm.integrity.slice(7), 'base64').toString('hex'), {flag:'wx'});
