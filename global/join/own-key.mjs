import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const isTool = /^[a-z][a-z0-9-]{0,63}$/, isKey = /^[A-Za-z0-9._~+/=-]{20,400}$/;

async function saved(path) {
 const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
 try {
  const info = await file.stat();
  if (!info.isFile() || info.uid !== process.getuid() || info.mode & 0o077 || info.size > 4096) return null;
  const [address, key, more] = (await file.readFile('utf8')).replace(/\n$/, '').split('\n'), url = new URL(address);
  return more === undefined && url.origin === address && url.protocol === 'https:' && isKey.test(key) ? { address, key } : null;
 } finally { await file.close(); }
}

/** The key the owner keeps in this company folder for the tool at `origin`, or null. The harness's own command, pack/own-key, writes
 * creds/own-keys/<tool>: the tool's address on the first line, the key on the second. It goes to that address and nowhere else, whatever
 * address the Business names. A file there that cannot be used is the owner's to save again, and is an error that names it. */
export async function ownKeyFor(folder, origin) {
 const directory = join(folder, 'creds', 'own-keys');
 let unusable;
 for (const name of (await readdir(directory).catch(() => [])).filter(name => isTool.test(name)).sort()) {
  const kept = await saved(join(directory, name)).catch(() => null);
  if (kept?.address === origin) return kept.key;
  if (!kept) unusable ??= name;
 }
 if (unusable) throw Error(`the key saved for ${unusable} cannot be used; save it again with pack/own-key ${unusable}`);
 return null;
}
