import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

// A repository's own GitHub Actions workflow deploying the very commit it runs at. The workflow that holds the
// repository's Cloudflare token is a file of that same commit, and that file names `rer deploy`, so the code and the
// decision to deploy it with operator trust have one author: isolation would guard the repository from itself.
// Events that run code someone else proposed (pull_request, pull_request_target, issue_comment, ...) never qualify,
// and neither does a checkout of any other commit or repository, such as a host building someone else's release.
const ownEvents = new Set(['push', 'workflow_dispatch', 'schedule', 'release']);
const oid = /^[a-f0-9]{40}$/;

export function ownWorkflowDeploy(argv, env = process.env) {
 const {GITHUB_REPOSITORY:repository, GITHUB_SHA:sha, GITHUB_WORKSPACE:workspace, GITHUB_WORKFLOW_REF:workflow} = env;
 if (env.GITHUB_ACTIONS !== 'true' || !ownEvents.has(env.GITHUB_EVENT_NAME)) return;
 if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !oid.test(sha ?? '') || !workspace || !isAbsolute(workspace)) return;
 // The running workflow file is this repository's own, read at the commit being deployed.
 if (!workflow?.startsWith(`${repository}/.github/workflows/`) || env.GITHUB_WORKFLOW_SHA !== sha) return;
 const at = argv.indexOf('--cwd');
 try {
  const cwd = realpathSync(resolve(at > 0 ? argv[at + 1] ?? '' : '.'));
  const part = relative(realpathSync(workspace), cwd);
  if (part.startsWith('..') || isAbsolute(part)) return;
  const head = execFileSync('git', ['-C', cwd, 'rev-parse', '--verify', '--quiet', '--end-of-options', 'HEAD^{commit}'],
   {encoding:'utf8', stdio:['ignore', 'pipe', 'ignore'], timeout:10_000}).trim();
  if (head !== sha) return;
 } catch { return; }
 return {repository, sha, workflow};
}
