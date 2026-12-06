import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// A repository's own GitHub Actions workflow deploying the very commit it runs at. The workflow that holds the
// repository's Cloudflare token is a file of that same commit, and that file names `rer deploy`, so the code and the
// decision to deploy it with operator trust have one author: isolation would guard the repository from itself.
// Events that run code someone else proposed (pull_request, pull_request_target, issue_comment, ...) never qualify,
// and neither does a checkout of any other commit or repository, nor a folder in the workspace that the commit does
// not hold, such as someone else's release a host's workflow downloaded there.
const ownEvents = new Set(['push', 'workflow_dispatch', 'schedule', 'release']);
const oid = /^[a-f0-9]{40}$/;

export function ownWorkflowDeploy(argv, env = process.env) {
 const {GITHUB_REPOSITORY:repository, GITHUB_SHA:sha, GITHUB_WORKSPACE:workspaceSetting, GITHUB_WORKFLOW_REF:workflow} = env;
 if (env.GITHUB_ACTIONS !== 'true' || !ownEvents.has(env.GITHUB_EVENT_NAME)) return;
 if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !oid.test(sha ?? '') || !workspaceSetting || !isAbsolute(workspaceSetting)) return;
 // The running workflow file is this repository's own, read at the commit being deployed.
 if (!workflow?.startsWith(`${repository}/.github/workflows/`) || env.GITHUB_WORKFLOW_SHA !== sha) return;
 const options = argv.includes('--') ? argv.slice(0, argv.indexOf('--')) : argv;
 const at = options.indexOf('--cwd');
 try {
  // Only the repository actions/checkout made at the workspace root is read; git never searches for another .git,
  // so nothing a downloaded folder carries (its own .git, config or hooks) runs or answers.
  const workspace = realpathSync(workspaceSetting), gitDir = join(workspace, '.git');
  if (!lstatSync(gitDir).isDirectory()) return;
  // The project rer deploys: the nearest folder with OPERATIONS.json from --cwd (or the working directory) up to
  // the workspace root.
  let root = realpathSync(resolve(at > 0 ? options[at + 1] ?? '' : '.'));
  const within = path => { const part = relative(workspace, path); return !part.startsWith('..') && !isAbsolute(part); };
  if (!within(root)) return;
  while (!existsSync(join(root, 'OPERATIONS.json'))) {
   if (root === workspace) return;
   root = dirname(root);
  }
  const git = args => execFileSync('git', ['--git-dir', gitDir, '--work-tree', workspace, '-c', 'core.fsmonitor=false', ...args],
   {cwd:workspace, encoding:'utf8', stdio:['ignore', 'pipe', 'ignore'], timeout:10_000, env:{...env, GIT_NO_LAZY_FETCH:'1', GIT_OPTIONAL_LOCKS:'0'}}).trim();
  if (git(['rev-parse', '--verify', '--quiet', '--end-of-options', 'HEAD^{commit}']) !== sha) return;
  // What rer runs for this project must be the commit's own: its OPERATIONS.json, package.json and declared adapter
  // are tracked at HEAD and unchanged in the working tree.
  const adapter = JSON.parse(readFileSync(join(root, 'OPERATIONS.json'), 'utf8'))?.seedContract?.adapter;
  const files = ['OPERATIONS.json', 'package.json', ...(typeof adapter === 'string' ? [adapter] : [])].map(file => resolve(root, file));
  for (const file of files) {
   if (!within(file)) return;
   const path = relative(workspace, file).split(sep).join('/');
   const committed = git(['rev-parse', '--verify', '--quiet', '--end-of-options', `HEAD:${path}`]);
   if (!oid.test(committed) || git(['hash-object', '--no-filters', '--', path]) !== committed) return;
  }
 } catch { return; }
 return {repository, sha, workflow};
}
