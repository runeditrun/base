import { execFileSync } from 'node:child_process';
import { trackedChanges } from './deploy-source.mjs';

// A seed's setup may write files Git tracks (its installer saves the company's
// name and colour in src/branding.json). rer deploy publishes committed code
// only, so after a successful setup rer commits the tracked files setup itself
// changed, on a company branch, and says so. A file that already had
// uncommitted changes before setup is left alone: those changes are not
// setup's to commit, and deploy names it. CI checkouts get no commit.
export function commitSetupWrites(root, before) {
 if (!before || process.env.CI === 'true') return undefined;
 const after = trackedChanges(root);
 const paths = (after ?? []).filter(path => !before.includes(path));
 if (!paths.length) return undefined;
 let top = root, branch;
 const git = (...args) => execFileSync('git', args, { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
 try {
  top = git('rev-parse', '--show-toplevel');
  branch = companyBranch(git);
  if (branch.create) git('switch', '-q', '-c', branch.name);
  git(...identity(git), 'commit', '-q', '-m', `Save setup's answers in ${paths.join(', ')}`, '--', ...paths);
  return { paths, branch: branch.name, commit: git('rev-parse', '--short', 'HEAD'), created: branch.create };
 } catch (error) {
  const said = String(error.stderr || error.message).trim().split('\n').filter(Boolean).at(-1);
  return { paths, failed: said ?? 'git failed' };
 }
}

// A setup that fails after writing those files would leave them uncommitted, and
// its retry would then count them as already changed and not commit them, so a
// deploy refused them. Put back what this attempt wrote; files that were already
// changed before it are never touched.
export function discardSetupWrites(root, before) {
 if (!before || process.env.CI === 'true') return;
 try {
  const paths = (trackedChanges(root) ?? []).filter(path => !before.includes(path));
  if (!paths.length) return;
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  execFileSync('git', ['checkout', '-q', 'HEAD', '--', ...paths], { cwd: top, stdio: ['ignore', 'pipe', 'pipe'] });
 } catch {}
}

// The branch setup commits on: the current one when it is a local branch with
// no upstream (the company's own), otherwise a new branch named company (or
// company-2, ...) at the current commit, so a checked-out tag or an upstream
// branch is never moved.
function companyBranch(git) {
 let current;
 try { current = git('symbolic-ref', '-q', '--short', 'HEAD'); } catch {}
 if (current) {
  try { git('rev-parse', '-q', '--verify', `${current}@{upstream}`); } catch { return { name: current, create: false }; }
 }
 for (let n = 1; ; n++) {
  const name = n === 1 ? 'company' : `company-${n}`;
  try { git('rev-parse', '-q', '--verify', `refs/heads/${name}`); } catch { return { name, create: true }; }
 }
}

// The checkout's own Git identity when it has one; a plain named one otherwise,
// so a computer with no Git identity still gets setup's commit.
function identity(git) {
 const has = key => { try { return Boolean(git('config', key)); } catch { return false; } };
 const name = has('user.name') || process.env.GIT_AUTHOR_NAME, email = has('user.email') || process.env.GIT_AUTHOR_EMAIL;
 return [...(name ? [] : ['-c', 'user.name=rer setup']), ...(email ? [] : ['-c', 'user.email=setup@rer.invalid'])];
}

// The one line setup prints about its commit.
export function setupCommitLine(result, invocation) {
 if (!result) return undefined;
 const files = result.paths.join(', ');
 if (result.failed) return `Setup changed ${files} but could not commit it (${result.failed}). ${invocation} deploy publishes committed code only: commit it before you deploy.`;
 return `Setup committed ${files} on ${result.created ? 'new ' : ''}branch ${result.branch} (${result.commit}), so ${invocation} deploy includes it. Nothing was pushed.`;
}
