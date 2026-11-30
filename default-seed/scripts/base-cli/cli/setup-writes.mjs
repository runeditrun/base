import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contained } from './project.mjs';
import { shared } from './shared.mjs';

// A seed's setup may write files Git tracks (its installer saves the company's
// name and colour in src/branding.json). rer setup records each tracked file it
// changed with a hash of the bytes it left, in the checkout's ignored installer
// state, so rer deploy publishes exactly those bytes with no commit step. Any
// other uncommitted change to a tracked file still stops the deploy.
const path = '.seed/installer/setup-writes.json';

// Tracked files that differ from the last commit, by path from the repository
// root, with the hash of their bytes (null for a deleted file). undefined
// outside a Git checkout or one with no commit yet.
export function trackedChanges(root) {
 const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
 let top, status;
 try { top = git('rev-parse', '--show-toplevel').trim(); git('rev-parse', 'HEAD'); status = git('status', '--porcelain', '-z', '--untracked-files=no'); }
 catch { return undefined; }
 const entries = status.split('\0'), changes = new Map();
 for (let index = 0; index < entries.length; index++) {
  if (!entries[index]) continue;
  const file = entries[index].slice(3);
  changes.set(file, hashOf(join(top, file)));
  // A rename or copy is followed by its original path.
  if (/^([RC].|.[RC])/.test(entries[index])) index++;
 }
 return changes;
}

function hashOf(file) {
 try { return createHash('sha256').update(readFileSync(file)).digest('hex'); }
 catch (error) { if (error.code === 'ENOENT' || error.code === 'EISDIR') return null; throw error; }
}

// The record a setup left. A missing or unreadable record accepts nothing.
function recorded(root) {
 try {
  const value = JSON.parse(readFileSync(join(root, path), 'utf8'));
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
 } catch { return {}; }
}

// After a successful setup: record the tracked files whose bytes it changed
// (`before` is trackedChanges from just before it ran), keeping an earlier
// setup's record only while the file still holds what that setup wrote.
export async function rememberSetupWrites(project, before) {
 const after = trackedChanges(project.root);
 if (!before || !after) return;
 const earlier = recorded(project.root), writes = {};
 for (const [file, hash] of after) if (hash && (hash !== before.get(file) || earlier[file] === hash)) writes[file] = hash;
 const { privateDirectory, writePrivateFile } = await shared('private-files.mjs');
 await privateDirectory(project.root, ['.seed', 'installer']);
 await contained(project.root, path, { optional: true, privateFile: true });
 await writePrivateFile(join(project.root, path), JSON.stringify(writes) + '\n');
}

// The changed tracked files a deploy must still refuse: all but those whose
// bytes are exactly what rer setup recorded writing.
export function unrecordedChanges(root, changes) {
 const writes = recorded(root);
 return [...changes].filter(([file, hash]) => !hash || writes[file] !== hash).map(([file]) => file);
}
