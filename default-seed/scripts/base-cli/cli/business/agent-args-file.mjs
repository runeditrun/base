import { open } from 'node:fs/promises';

const limit = 1024 * 1024;

/** The text of --args-file PATH, or of stdin for "-". A file that group or others can read is refused (it carries sign-in
 * data), with the chmod that fixes it; the refusal never prints the contents. Returns the text; the caller parses it. */
export async function readArgsFile(path, { Usage, stdin = process.stdin } = {}) {
 if (path === '-') {
  if (stdin.isTTY) throw new Usage('--args-file - reads stdin, but nothing is piped in. Pipe the JSON object in, or pass a file path.');
  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
   size += chunk.length;
   if (size > limit) throw new Usage('--args-file - is over 1 MB of JSON.');
   chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
 }
 let handle;
 try { handle = await open(path, 'r'); } catch (error) {
  throw new Usage(error?.code === 'ENOENT' ? `No file at ${path} for --args-file.` : `Could not read ${path} for --args-file.`);
 }
 try {
  const info = await handle.stat();
  if (!info.isFile()) throw new Usage(`${path} is not a file. Pass a file path, or - for stdin.`);
  if (process.platform !== 'win32' && info.mode & 0o077) throw new Usage(`${path} can be read by other users, and --args-file may carry sign-in data. Run: chmod 600 '${path.replaceAll("'", "'\\''")}'`);
  if (info.size > limit) throw new Usage(`${path} is over 1 MB.`);
  return await handle.readFile('utf8');
 } finally { await handle.close(); }
}
