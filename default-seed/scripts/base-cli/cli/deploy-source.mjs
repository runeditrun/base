import { finishUpload, finishPublicWorker } from './deploy-outcome.mjs';
import { rerInvocation } from './shared.mjs';
import { execFileSync } from 'node:child_process';
import { refuse } from './errors.mjs';
import { deployAgain } from './deploy-inputs.mjs';

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// Tracked files that differ from the last commit, by path from the repository
// root. undefined outside a Git checkout or one with no commit yet.
export function trackedChanges(root) {
 let status;
 try { git(root, 'rev-parse', 'HEAD'); status = git(root, 'status', '--porcelain', '-z', '--untracked-files=no'); }
 catch { return undefined; }
 const entries = status.split('\0'), paths = [];
 for (let index = 0; index < entries.length; index++) {
  if (!entries[index]) continue;
  paths.push(entries[index].slice(3));
  // A rename or copy is followed by its original path.
  if (/^([RC].|.[RC])/.test(entries[index])) index++;
 }
 return paths;
}

const commitHint = 'commit them (git commit -am "Describe the change") or discard them';

// rer deploy publishes the checkout's last commit: the deploy identity names it.
// Say so before any build or upload, naming the tracked files that differ.
export function committedSource(root, options, pending) {
 const stopped = (reason, guidance) => refuse(pending
  ? `${reason}\nThe recorded ${pending.publicWorker ? 'public Worker' : 'Worker'} upload is pending verification.\n${(pending.publicWorker ? finishPublicWorker : finishUpload)(deployAgain(options))}`
  : `${reason}${guidance}`);
 const again = deployAgain(options);
 const paths = trackedChanges(root);
 if (!paths) {
  const reason = `${rerInvocation()} deploy publishes the checkout's last Git commit, and this checkout has none.`;
  throw stopped(reason, ` Commit the source with Git, then run ${again} again. Nothing was uploaded.`);
 }
 if (!paths.length) return git(root, 'rev-parse', 'HEAD').trim();
 const shown = paths.slice(0, 20).map(path => `  ${path}`);
 if (paths.length > shown.length) shown.push(`  and ${paths.length - shown.length} more`);
 const reason = `Deploy stopped before building: these tracked files have changes that are not committed:\n${shown.join('\n')}`;
 if (pending) throw stopped(`${reason}\nSet them aside first (git stash) and put them back once this deploy has finished.`);
 throw stopped(reason, `\nrer deploy publishes the last commit. To include them, ${commitHint}, then run ${again} again. Nothing was uploaded.`);
}

// The dry run builds the working tree, so it says in one line what a real
// deploy would stop on: tracked files not committed, or no commit at all.
export function uncommittedNotice(root) {
 const paths = trackedChanges(root);
 if (!paths) return { line: `Not deployable yet: ${rerInvocation()} deploy publishes committed code only, and this checkout has no Git commit. Commit the source with Git first.`, paths: [] };
 if (!paths.length) return undefined;
 const named = paths.length > 10 ? `${paths.slice(0, 10).join(', ')} and ${paths.length - 10} more` : paths.join(', ');
 return { line: `Not committed, so a real deploy stops on: ${named}. ${rerInvocation()} deploy publishes committed code only; to include them, ${commitHint}.`, paths };
}
