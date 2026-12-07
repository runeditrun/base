import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { help, parse } from './parse.mjs';
import { output } from './output.mjs';
import { refuse, RerError } from './errors.mjs';
import { controlRequired, trustedNextStep } from './isolated-deploy-next-step.mjs';
import { unavailable } from './isolated-deploy-controller-authority.mjs';
import { ownWorkflowDeploy } from './own-workflow-deploy.mjs';

// Read only caller input at the public entry, before checkout bootstrap, tool
// selection, adapter discovery or any project-controlled code. An expected-deploy
// requirement or preparation never reaches the trusted path, which cannot honour it.
// A repository's own CI deploying its own commit is operator-trusted unless the caller
// chose otherwise: any RER_DEPLOY_TRUST, a control folder or a Business grant.
export function requiresIsolation(argv, env = process.env) {
 if (argv[0] !== 'deploy') return false;
 if (env.RER_DEPLOY_CONTROL !== undefined || env.RER_DEPLOY_EXPECTED !== undefined || argv.includes('--expect-release')) return true;
 if (env.RER_DEPLOY_TRUST === 'operator-trusted') return false;
 if (env.RER_DEPLOY_TRUST !== undefined || env.RER_BUSINESS_GRANT !== undefined) return true;
 const own = ownWorkflowDeploy(argv, env);
 if (!own) return true;
 // A pinned rer this launcher hands the deploy to reads the same setting.
 env.RER_DEPLOY_TRUST = 'operator-trusted';
 process.stderr.write(`Operator-trusted deploy: ${own.repository}'s own GitHub Actions workflow (${own.workflow}) is deploying the commit it runs at, ${own.sha}. Set RER_DEPLOY_TRUST=isolated and RER_DEPLOY_CONTROL to deploy it isolated instead.\n`);
 return false;
}

const expectFlags = new Set(['--expect-release','--anchors','--anchors-environment','--cwd','--environment','--env-file','--non-interactive','--json']);

async function sourceDirectory(options) {
 const requested = await realpath(options.cwd);
 let dir = requested;
 while (!(await lstat(join(dir, '.git')).catch(() => undefined))) {
  const parent = dirname(dir);
  if (parent === dir) throw unavailable('Isolated deploy requires a Git checkout with committed source.');
  dir = parent;
 }
 return {checkout:dir, root:options.supplied.has('--cwd') ? requested : dir};
}

export async function isolatedDeploy(argv) {
 let options = { verb:'deploy', json:argv.includes('--json') }, out = output(options);
 try {
  options = parse(argv); out = output(options);
  if (options.help) {
   const usage = help('deploy');
   if (options.json) { out.event('help', {usage}); out.result(true, 0); } else out.human(usage);
   return 0;
  }
  if (options.setSecret || options.unsetSecret || options.rotateSecret || options.reopenInstallationKey)
   throw unavailable('Isolated deploy cannot change secrets or reopen installation keys.');
  const requireExpected = process.env.RER_DEPLOY_EXPECTED !== undefined;
  if (requireExpected && process.env.RER_DEPLOY_EXPECTED !== 'required')
   throw refuse('RER_DEPLOY_EXPECTED accepts only required. Unset it to deploy without an operator-approved expected build.');
  if ((requireExpected || options.expectRelease) && process.env.RER_DEPLOY_TRUST === 'operator-trusted')
   throw refuse('An expected deploy binds only isolated deploy. Unset RER_DEPLOY_TRUST and set RER_DEPLOY_CONTROL. Nothing was built or uploaded.');
  if (process.env.RER_DEPLOY_TRUST && process.env.RER_DEPLOY_TRUST !== 'isolated')
   throw refuse('Choose one operator deploy trust level. Use RER_DEPLOY_CONTROL for isolated deploy and unset RER_DEPLOY_TRUST.');
  const control = process.env.RER_DEPLOY_CONTROL;
  if (!control || !isAbsolute(control)) throw await controlRequired(argv, options);
  if (options.demo || options.platform === 'container' || options.putBack || options.versionOnly || options.forwarded.length)
   throw unavailable('Isolated deploy supports a static Site, an application Worker, their dry runs, and recorded application removal.');
  if (options.remove && !options.yes) throw refuse('Use --remove --yes to remove the recorded installation.');
  const {root,checkout} = await sourceDirectory(options);
  const controller = await realpath(fileURLToPath(new URL('..', import.meta.url)));
  const rel = relative(checkout, controller);
  if (rel === '' || (rel !== '..' && !rel.startsWith('../'))) throw refuse('Use an operator-installed rer launcher outside the source checkout.');
  const controlRoot = resolve(control);
  const cancellation = new AbortController();
  const interrupt = () => cancellation.abort(new Error('Isolated deploy interrupted.'));
  process.once('SIGTERM', interrupt); process.once('SIGINT', interrupt);
  try {
   if (options.expectRelease) {
    if ([...options.supplied].some(flag => !expectFlags.has(flag)) || !options.anchors)
     throw refuse('--expect-release takes --anchors, optional --anchors-environment test, and the deploy\'s --cwd, --environment and --env-file. Nothing was built or written.');
    const { expectDeploy } = await import('./deploy-expect.mjs');
    const { isolatedRevision } = await import('./isolated-revision.mjs');
    const { isolatedBuild } = await import('./isolated-build.mjs');
    const source = await isolatedRevision(root);
    out.result(true, 0, await expectDeploy({checkout, controlRoot, source, options, out,
     build: inputs => isolatedBuild({root,sourceSha:source.sha,inputs:{...inputs,dryRun:false},signal:cancellation.signal})}));
    return 0;
   }
   if (options.site) {
    const { isolatedSiteDeploy } = await import('./isolated-site-deploy.mjs');
    out.result(true, 0, await isolatedSiteDeploy({root,checkout,controlRoot,options,out,signal:cancellation.signal}));
    return 0;
   }
   const { isolatedOwnerDeploy } = await import('./isolated-deploy-controller.mjs');
   const { isolatedRevision } = await import('./isolated-revision.mjs');
   const { isolatedBuild } = await import('./isolated-build.mjs');
   const source = options.remove ? undefined : await isolatedRevision(root);
   const result = await isolatedOwnerDeploy({root:checkout,controlRoot,source,currentSource:() => isolatedRevision(root),options,out,signal:cancellation.signal,requireExpected,
    prepare: inputs => isolatedBuild({root,sourceSha:source.sha,inputs:{...inputs,dryRun:Boolean(options.dryRun)},signal:cancellation.signal})});
   out.result(true, 0, result);
   return 0;
  } finally {
   process.removeListener('SIGTERM', interrupt); process.removeListener('SIGINT', interrupt);
  }
 } catch (cause) {
  let error = cause instanceof RerError ? cause : Object.assign(refuse(cause.message), {trustedAlternative:cause.trustedAlternative, dockerUnavailable:cause.dockerUnavailable});
  if (error.trustedAlternative) error = await trustedNextStep(error, argv, options);
  out.error(error); out.result(false, error.exitCode); return error.exitCode;
 }
}
