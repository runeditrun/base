import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { help, parse } from './parse.mjs';
import { output } from './output.mjs';
import { refuse, RerError } from './errors.mjs';

// Read only caller input at the public entry, before checkout bootstrap, tool
// selection, adapter discovery or any project-controlled code.
export function requiresIsolation(argv, env = process.env) {
 return argv[0] === 'deploy' && (env.RER_DEPLOY_TRUST !== 'operator-trusted' || env.RER_DEPLOY_CONTROL !== undefined);
}

async function sourceDirectory(options) {
 const requested = await realpath(options.cwd);
 let dir = requested;
 while (!(await lstat(join(dir, '.git')).catch(() => undefined))) {
  const parent = dirname(dir);
  if (parent === dir) throw refuse('Isolated deploy requires a Git checkout with committed source.');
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
   throw refuse('Isolated deploy cannot change secrets or reopen installation keys. Use the deploying checkout only if you trust its code and installed dependencies. For that invocation, unset RER_DEPLOY_CONTROL and set RER_DEPLOY_TRUST=operator-trusted.');
  if (process.env.RER_DEPLOY_TRUST && process.env.RER_DEPLOY_TRUST !== 'isolated')
   throw refuse('Choose one operator deploy trust level. Use RER_DEPLOY_CONTROL for isolated deploy and unset RER_DEPLOY_TRUST.');
  const control = process.env.RER_DEPLOY_CONTROL;
  if (!control || !isAbsolute(control)) throw refuse('Isolated deploy requires RER_DEPLOY_CONTROL to name an absolute, operator-owned directory outside the source checkout. See the isolated deploy instructions.');
  if (options.demo || options.platform === 'container' || options.putBack || options.versionOnly || options.forwarded.length)
   throw refuse('Isolated deploy supports a static Site, an application Worker, their dry runs, and recorded application removal.');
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
   if (options.site) {
    const { isolatedSiteDeploy } = await import('./isolated-site-deploy.mjs');
    out.result(true, 0, await isolatedSiteDeploy({root,checkout,controlRoot,options,out,signal:cancellation.signal}));
    return 0;
   }
   const { isolatedOwnerDeploy } = await import('./isolated-deploy-controller.mjs');
   const { isolatedRevision } = await import('./isolated-revision.mjs');
   const { isolatedBuild } = await import('./isolated-build.mjs');
   const source = options.remove ? undefined : await isolatedRevision(root);
   const result = await isolatedOwnerDeploy({root:checkout,controlRoot,source,options,out,signal:cancellation.signal,
    prepare: inputs => isolatedBuild({root,sourceSha:source.sha,inputs:{...inputs,dryRun:Boolean(options.dryRun)},signal:cancellation.signal})});
   out.result(true, 0, result);
   return 0;
  } finally {
   process.removeListener('SIGTERM', interrupt); process.removeListener('SIGINT', interrupt);
  }
 } catch (cause) {
  const error = cause instanceof RerError ? cause : refuse(cause.message);
  out.error(error); out.result(false, error.exitCode); return error.exitCode;
 }
}
