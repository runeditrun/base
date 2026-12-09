import { lstat, readdir, realpath } from 'node:fs/promises';
import { dirname, basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';
import { ownerStateTarget, ownerWorkerName } from '../modules/deploy-kit/owner.mjs';
import { publicWorkerName } from '../modules/deploy-kit/public-worker.mjs';
import { refuse } from './errors.mjs';

// A refusal that the operator-trusted mode can get past. The isolated deploy appends the exact command.
export const unavailable = (message, extra = {}) => Object.assign(refuse(message), {trustedAlternative:true, ...extra});

// The self-hosted Business operation can add the proved domain and keep older widget domains.
// Its response arrives after the widget and Worker secret writes. Managed grants cannot call it.
export function checkIsolatedTurnstile(turnstile) {
 if (turnstile && process.env.RER_BUSINESS_GRANT)
  throw refuse('Isolated Turnstile deploy needs a Business grant bound to this installation and its exact workers.dev hostname. On self-hosted accounts, turnstile.widget can include additional domains. Managed hosting has no widget operation.');
}

// What the isolated controller requires of a release's own declarations, as data. The plain deploy's route choice
// reads the same checks, so a checkout it sends to isolation is not refused here for its declarations.
// `settings`: the deploy's settings values. A declared public origin setting serves a custom origin only when it has a
// value there; unset, the Worker keeps its workers.dev origin. The route check passes none.
export function isolationBlocker(declaration, claim, dependencies = [], settings = {}) {
 const customOrigin = declaration.publicOriginSetting && String(settings[declaration.publicOriginSetting] ?? '').trim();
 if (declaration.workersDev === false || customOrigin)
  return {reason:'it serves its own public address, and isolated owner sign-in needs the Worker\'s workers.dev address', message:'Isolated owner bootstrap requires the intended Worker’s own workers.dev origin.'};
 if (!claim?.tokenField || !claim.emailField || ![claim.tokenField, claim.emailField].every(key => declaration.secrets?.some(s => s.binding === key)))
  return {reason:'its setup declares no owner claim with a setup token and owner mailbox, which isolated owner bootstrap needs', message:'Declare the owner mailbox and setup token in the approved setup and deploy declarations.'};
 if (claim.mode === 'idp') return {reason:'its owner claim uses an identity provider', message:'This isolated deploy supports a declarative setup-token owner bootstrap. Supply a compatible setup manifest.'};
 if (dependencies.some(item => !item?.optional))
  return {reason:'it requires a linked dependency, which the isolated controller cannot connect', message:'This isolated controller supports declarative owner bootstrap without dependency link credentials. Resolve the required dependency before deploying.'};
}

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

// `readSettings(localOnlyKeys)`: the deploy's private settings values, read once target.json names its local-only keys.
export async function targetAuthority(root, declaration, environment, claim, readSettings = async () => ({})) {
 const target = JSON.parse(await regularBytes(join(root, 'target.json'), 16 * 1024));
 if (target?.project !== declaration.project || target.environment !== environment || target.worker !== ownerWorkerName(declaration.project, environment))
  throw refuse('The operator-selected project, environment and Worker must match the approved deploy declaration.');
 // A companion public Worker is a second upload: the operator approves its name too.
 const publicWorker = declaration.publicWorker === undefined ? undefined : publicWorkerName(target.worker, environment, declaration.publicWorker.suffix);
 if (target.publicWorker !== publicWorker)
  throw refuse(publicWorker ? `The approved deploy declaration also uploads the public Worker ${publicWorker}. To approve it, set "publicWorker": "${publicWorker}" in ${join(root, 'target.json')} and rerun.`
   : 'target.json names a public Worker that the approved deploy declaration does not declare. Remove "publicWorker" from target.json.');
 if (target.mailOffSignIn !== undefined && target.mailOffSignIn !== 'rer signin') throw refuse('The supported declarative mail-off sign-in command is rer signin.');
 if (target.localOnlyKeys !== undefined && (!Array.isArray(target.localOnlyKeys) || !target.localOnlyKeys.every(key => /^[A-Z][A-Z0-9_]*$/.test(key)))) throw refuse('Declare local-only setting names as an array in target.json.');
 const blocker = isolationBlocker(declaration, claim, [], await readSettings(target.localOnlyKeys ?? []));
 if (blocker) throw unavailable(blocker.message);
 for (const item of declaration.secrets ?? []) {
  if (/^(?:CLOUDFLARE_|CF_|RER_DEPLOY_CONTROL$|RER_LINK_TOKEN_)/i.test(item.environment)) throw refuse('Cloudflare and controller inputs cannot supply a Worker binding.');
 }
 const pointer = join(root, '.rer', 'deploy', environment + '.hook.json');
 if (await lstat(pointer).then(() => true, error => { if (error.code !== 'ENOENT') throw error; return false; }))
  throw refuse('The isolated controller requires its ordinary per-environment receipt. A deploy-hook state pointer cannot select this destination.');
 if (target.sourceProject !== undefined) ownerWorkerName(target.sourceProject, environment);
 const owner = {path:route(target.ownerPath ?? claim.path ?? '/auth/bootstrap'), returnTo:route(target.returnTo ?? '/')};
 return {project:target.project,sourceProject:target.sourceProject ?? target.project,environment,worker:target.worker,...(publicWorker ? {publicWorker} : {}),owner,mailOffSignIn:target.mailOffSignIn,localOnlyKeys:target.localOnlyKeys ?? [],limits:target.limits};
}

export async function checkRecordedTarget(root, intended, env, offline) {
 const statePath = join(root, '.rer', 'deploy', intended.environment + '.json');
 const state = await ownerStateTarget({accountId:env.CLOUDFLARE_ACCOUNT_ID}, {...intended,statePath,offline});
 if (state.worker !== intended.worker) throw refuse('The private deployment receipt belongs to a different Worker.');
 return state.origin;
}
