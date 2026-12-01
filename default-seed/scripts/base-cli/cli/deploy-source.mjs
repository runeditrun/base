import { rerInvocation } from '../onboarding/rer-invocation.mjs';
import { execFileSync } from 'node:child_process';
import { refuse } from './errors.mjs';
import { deployAgain } from './deploy-inputs.mjs';
import { trackedChanges, unrecordedChanges } from './setup-writes.mjs';

// rer deploy publishes the checkout's last commit: the deploy identity names it.
// Say so before any build or upload, naming the tracked files that differ. The
// files rer setup wrote (setup-writes.mjs) deploy as setup left them.
export function committedSource(root, options) {
 const again = deployAgain(options);
 const changes = trackedChanges(root);
 if (!changes) throw refuse(`${rerInvocation()} deploy publishes the checkout's last Git commit, and this checkout has none. Commit the source with Git, then run ${again} again. Nothing was uploaded.`);
 const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
 const paths = unrecordedChanges(root, changes);
 if (!paths.length) return sha;
 const shown = paths.slice(0, 20).map(path => `  ${path}`);
 if (paths.length > shown.length) shown.push(`  and ${paths.length - shown.length} more`);
 throw refuse(`Deploy stopped before building: these tracked files have changes that are not committed:\n${shown.join('\n')}\nrer deploy publishes the last commit. Commit the changes (for example git commit -am "Describe the change") or discard them, then run ${again} again. Nothing was uploaded.`);
}
