import { lstat, readdir, realpath } from 'node:fs/promises';
import { dirname, basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';
import { ownerStateTarget, ownerWorkerName } from '../modules/deploy-kit/owner.mjs';
import { refuse } from './errors.mjs';
import { unavailable } from './isolated-deploy-next-step.mjs';

const contains = (root, path) => {
 const part = relative(root, path);
 return part === '' || part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part);
};
const own = status => typeof process.getuid === 'function' && status.uid === process.getuid();

// On macOS /var and /tmp are root-owned links. A source-owned link may never
// redirect the controller to an operator file, even when the final file is private.
async function operatorParents(path, source) {
 let part = dirname(resolve(path));
 for (;;) {
  const status = await lstat(part);
  if (contains(source, part) || status.isSymbolicLink() && status.uid !== 0 ||
      status.uid !== 0 && !own(status) || status.isDirectory() && (status.mode & 0o022) && !(status.mode & 0o1000))
   throw refuse('Keep the deployment directory and private inputs beneath operator-controlled directories outside the checkout.');
  const parent = dirname(part);
  if (parent === part) break;
  part = parent;
 }
}

export async function protectedControl(root, path) {
 if (!path || !isAbsolute(path)) throw refuse('Set RER_DEPLOY_CONTROL to the absolute path of the operator-owned private deployment directory.');
 const source = await realpath(root);
 await operatorParents(path, source);
 const control = await realpath(path);
 await operatorParents(control, source);
 if (contains(source, resolve(path)) || contains(source, control) || contains(control, source)) throw refuse('The private deployment directory and the checkout must be separate.');
 const top = await lstat(path);
 if (!top.isDirectory() || !own(top) || top.mode & 0o077) throw refuse('RER_DEPLOY_CONTROL must be an operator-owned private directory (0700).');
 // This projection is the only filesystem root used by the trusted deploy. Check its
 // descendants too: older state files and private directories can survive across runs.
 const inspect = async directory => {
  for (const name of await readdir(directory)) {
   const child = join(directory, name), stat = await lstat(child);
   if (!own(stat) || stat.mode & 0o022 || !(stat.isDirectory() || stat.isFile() && stat.nlink === 1))
    throw refuse('The deployment directory must contain only operator-owned files and directories, without links or other writers.');
   if (stat.isDirectory()) await inspect(child);
  }
 };
 await inspect(control);
 return {source, control};
}

export async function externalInput(source, path) {
 if (path === undefined) return;
 if (!isAbsolute(path) || contains(source, resolve(path))) throw refuse('Pass private deploy inputs by absolute paths outside the checkout.');
 await operatorParents(path, source);
 const file = join(await realpath(dirname(path)), basename(path));
 await operatorParents(file, source);
 const status = await lstat(file);
 if (contains(source, file) || !own(status) || !status.isFile() || status.nlink !== 1) throw refuse('Private deploy inputs must be operator-owned regular files outside the checkout, without links.');
 return file;
}

// A path that can be compared as written, independently of URL parser normalization.
function route(value) {
 if (typeof value !== 'string' || !/^\/(?:[A-Za-z0-9_~-]+(?:\/[A-Za-z0-9_~-]+)*)?$/.test(value))
  throw refuse('Use a canonical same-origin path for the isolated owner bootstrap and return destination.');
 return value;
}

export async function targetAuthority(root, declaration, environment, claim) {
 const target = JSON.parse(await regularBytes(join(root, 'target.json'), 16 * 1024));
 if (target?.project !== declaration.project || target.environment !== environment || target.worker !== ownerWorkerName(declaration.project, environment))
  throw refuse('The operator-selected project, environment and Worker must match the approved deploy declaration.');
 if (declaration.workersDev === false || declaration.publicOriginSetting)
  throw unavailable('Isolated owner bootstrap requires the intended Worker’s own workers.dev origin.');
 if (!claim?.tokenField || !claim.emailField || ![claim.tokenField, claim.emailField].every(key => declaration.secrets?.some(s => s.binding === key)))
  throw refuse('Declare the owner mailbox and setup token in the approved setup and deploy declarations.');
 if (claim.mode === 'idp') throw unavailable('This isolated deploy supports a declarative setup-token owner bootstrap. Supply a compatible setup manifest.');
 if (target.mailOffSignIn !== undefined && target.mailOffSignIn !== 'rer signin') throw refuse('The supported declarative mail-off sign-in command is rer signin.');
 if (target.localOnlyKeys !== undefined && (!Array.isArray(target.localOnlyKeys) || !target.localOnlyKeys.every(key => /^[A-Z][A-Z0-9_]*$/.test(key)))) throw refuse('Declare local-only setting names as an array in target.json.');
 for (const item of declaration.secrets ?? []) {
  if (/^(?:CLOUDFLARE_|CF_|RER_DEPLOY_CONTROL$|RER_LINK_TOKEN_)/i.test(item.environment)) throw refuse('Cloudflare and controller inputs cannot supply a Worker binding.');
 }
 const pointer = join(root, '.rer', 'deploy', environment + '.hook.json');
 if (await lstat(pointer).then(() => true, error => { if (error.code !== 'ENOENT') throw error; return false; }))
  throw refuse('The isolated controller requires its ordinary per-environment receipt. A deploy-hook state pointer cannot select this destination.');
 if (target.sourceProject !== undefined) ownerWorkerName(target.sourceProject, environment);
 const owner = {path:route(target.ownerPath ?? claim.path ?? '/auth/bootstrap'), returnTo:route(target.returnTo ?? '/')};
 return {project:target.project,sourceProject:target.sourceProject ?? target.project,environment,worker:target.worker,owner,mailOffSignIn:target.mailOffSignIn,localOnlyKeys:target.localOnlyKeys ?? [],limits:target.limits};
}

export async function checkRecordedTarget(root, intended, env, offline) {
 const statePath = join(root, '.rer', 'deploy', intended.environment + '.json');
 const state = await ownerStateTarget({accountId:env.CLOUDFLARE_ACCOUNT_ID}, {...intended,statePath,offline});
 if (state.worker !== intended.worker) throw refuse('The private deployment receipt belongs to a different Worker.');
 return state.origin;
}
