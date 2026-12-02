import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { contained } from './project.mjs';
import { missing, refuse } from './errors.mjs';
import { answersRule } from './contract.mjs';

const shell = value => /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
const within = (checkout, path) => { const rel = relative(checkout, path); return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)); };

// The answers file's text, and its checkout-relative path when it sits in the
// checkout (a build must hide it then). A file outside the checkout is read
// only when it is the caller's own private regular file, opened without
// following a link.
export async function readAnswersFile(root, given) {
 const checkout = await realpath(root);
 if (typeof given === 'string' && isAbsolute(given)) {
  const folder = await realpath(dirname(given)).catch(() => resolve(dirname(given)));
  const file = join(folder, basename(given));
  if (!within(checkout, file)) return { text: await readPrivate(given, file) };
  given = relative(checkout, file);
 }
 let path;
 try { path = await contained(root, given, { privateFile: true }); }
 catch (error) {
  if (!error.outsideCheckout) throw error;
  const absolute = resolve(checkout, String(given));
  throw refuse(`Answers file ${JSON.stringify(given)} leaves the checkout; a relative --answers path is read from the checkout ${checkout}. For a file outside it, pass its absolute path: --answers ${shell(absolute)}. ${answersRule}.`);
 }
 return { text: await readPrivate(given, path), inside: relative(checkout, path) };
}

async function readPrivate(shown, path) {
 let status;
 try { status = await lstat(path); }
 catch (error) { if (error.code === 'ENOENT') throw missing(`Missing answers file: ${shown}. ${answersRule}.`); throw error; }
 if (status.isSymbolicLink()) throw refuse(`Answers file ${shown} is a symlink, and rer refuses symlinks. Pass the file it points to by its own absolute path. ${answersRule}.`);
 requirePrivate(status, shown);
 const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
 try {
  const opened = await handle.stat();
  if (opened.ino !== status.ino || opened.dev !== status.dev) throw refuse(`Answers file ${shown} was replaced while rer read it. Run the same command again.`);
  requirePrivate(opened, shown);
  return await handle.readFile('utf8');
 } finally { await handle.close(); }
}

function requirePrivate(status, shown) {
 if (!status.isFile()) throw refuse(`Answers file ${shown} is not a regular file. ${answersRule}.`);
 if (process.getuid && status.uid !== process.getuid()) throw refuse(`Answers file ${shown} belongs to another user. Copy it to a file you own, run chmod 600 on the copy, then pass the copy. ${answersRule}.`);
 if (status.nlink !== 1) throw refuse(`Answers file ${shown} has another hard link. Copy it to a new file, run chmod 600 on the copy, then pass the copy. ${answersRule}.`);
 if (status.mode & 0o7177) throw refuse(`Answers file ${shown} has mode ${(status.mode & 0o7777).toString(8).padStart(4, '0')}; use owner read/write permissions. Run: chmod 600 ${shell(shown)}, then run the same command again.`);
}
