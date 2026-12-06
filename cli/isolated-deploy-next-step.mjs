import { lstat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';
import { parseJsonc } from '../modules/deploy-kit/jsonc.mjs';
import { ownerWorkerName } from '../modules/deploy-kit/owner.mjs';
import { validateLimits } from '../modules/deploy-kit/validation.mjs';
import { refuse } from './errors.mjs';
import { rerInvocation } from './shared.mjs';
import { runningVersion } from './version.mjs';

// The exact commands an operator copies after an isolated deploy refuses. They are built from caller
// input and the checkout's deploy files read as bounded data; nothing here loads or runs project code.

const guide = 'https://github.com/runeditrun/base/blob/main/global/README.md';
const sh = value => /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
const inside = (root, path) => { const part = relative(root, path); return part === '' || !part.startsWith('..') && !isAbsolute(part); };

// A refusal that the operator-trusted mode can get past. The isolated deploy appends the exact command.
export const unavailable = (message, extra = {}) => Object.assign(refuse(message), {trustedAlternative:true, ...extra});

async function checkoutRoot(cwd) {
 let dir = await realpath(cwd);
 while (!(await lstat(join(dir, '.git')).catch(() => undefined))) {
  const parent = dirname(dir);
  if (parent === dir) return;
  dir = parent;
 }
 return dir;
}

async function context(argv, options) {
 const requested = await realpath(options.cwd ?? process.cwd()).catch(() => undefined);
 const checkout = requested && await checkoutRoot(requested);
 const root = options.supplied?.has('--cwd') ? requested : checkout ?? requested;
 // An in-checkout launcher (a pinned copy) cannot run the isolated deploy. Name the published one, run from outside.
 const controller = await realpath(fileURLToPath(new URL('..', import.meta.url)));
 const pinned = checkout && inside(checkout, controller);
 const prefix = pinned ? `cd ${sh(homedir())} && ` : '';
 const launcher = pinned ? `npx -y -- @runeditrun/rer@${runningVersion({stampSource:false})}` : rerInvocation();
 const args = [];
 for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '--cwd') { i++; continue; }
  args.push(sh(argv[i]));
 }
 // `deploy(setting)` runs the same deploy with `setting` in its environment.
 const deploy = setting => prefix + [setting, launcher, 'deploy', ...(root ? ['--cwd', sh(root)] : []), ...args].join(' ');
 return {root, checkout, deploy, environment:options.environment ?? 'production'};
}

const json = async path => JSON.parse(String(await regularBytes(path, 1024 * 1024)));

// The approved target for this checkout's own production (or --environment) installation.
async function proposedTarget(root, environment) {
 const declaration = await json(join(root, 'deploy.json'));
 await regularBytes(join(root, 'rer-setup.json'), 1024 * 1024);
 const project = declaration?.project;
 const target = {project, environment, worker:ownerWorkerName(project, environment), ownerPath:'/auth/bootstrap'};
 for (const name of ['wrangler.jsonc', 'wrangler.json']) {
  const config = await regularBytes(join(root, name), 1024 * 1024).then(bytes => parseJsonc(String(bytes)), () => undefined);
  if (config === undefined) continue;
  if (config?.limits !== undefined) { validateLimits(config.limits); target.limits = config.limits; }
  break;
 }
 return target;
}

// An expected deploy binds only the isolated mode, so no trusted command is offered for it.
const expectsBuild = options => Boolean(options.expectRelease) || process.env.RER_DEPLOY_EXPECTED !== undefined;

const trustedNote = 'To deploy code you trust, together with its installed dependencies, run it once in operator-trusted mode instead (secret changes need this mode):';

// The refusal for a plain `rer deploy`: the control folder this checkout needs, and the exact rerun.
export async function controlRequired(argv, options) {
 const lead = 'Isolated deploy requires RER_DEPLOY_CONTROL to name an absolute, operator-owned directory outside the source checkout. Nothing was built or uploaded.';
 const {root, checkout, deploy, environment} = await context(argv, options).catch(() => ({}));
 const trusted = checkout && !expectsBuild(options) ? deploy('RER_DEPLOY_TRUST=operator-trusted') : undefined;
 const target = !options.site && root ? await proposedTarget(root, environment).catch(() => undefined) : undefined;
 if (!target) {
  const anchor = options.site ? '#isolated-static-site-deployment' : '#isolated-worker-deployment';
  const missing = options.site ? '' : root ? `\n\nNo readable deploy.json and rer-setup.json were found in ${root}. Run this from the checkout you want to deploy, or pass --cwd with its path.` : '';
  return Object.assign(refuse(`${lead}${missing}\n\nIsolated deploy instructions: ${guide}${anchor}${trusted ? `\n\n${trustedNote}\n\n  ${trusted}` : ''}`), {nextSteps:{...(trusted ? {trusted} : {})}});
 }
 const control = join(homedir(), '.rer', 'deploy-control', target.worker);
 const prepare = `(umask 077 && mkdir -p ${sh(control)} && cp ${sh(join(root, 'deploy.json'))} ${sh(join(root, 'rer-setup.json'))} ${sh(control + '/')} && printf '%s\\n' ${sh(JSON.stringify(target))} > ${sh(join(control, 'target.json'))})`;
 const rerun = deploy(`RER_DEPLOY_CONTROL=${sh(control)}`);
 return Object.assign(refuse([
  lead,
  'To deploy isolated (the default, for code you did not write; needs Docker), copy this checkout\'s deploy files into a private folder outside it, which approves them, then rerun with that folder:',
  `  ${prepare}\n  ${rerun}`,
  ...(trusted ? [trustedNote, `  ${trusted}`] : []),
  `Isolated deploy instructions: ${guide}#isolated-worker-deployment`,
 ].join('\n\n')), {nextSteps:{isolated:[prepare, rerun], ...(trusted ? {trusted} : {}), control}});
}

// Appended to a refusal that only the operator-trusted mode can get past.
export async function trustedNextStep(error, argv, options) {
 const docker = error.dockerUnavailable ? 'Start Docker Engine and rerun the same command.' : '';
 const {checkout, deploy} = await context(argv, options).catch(() => ({}));
 if (!checkout || expectsBuild(options)) {
  if (docker) error.message = `${error.message}\n\n${docker}`;
  return error;
 }
 const trusted = deploy('env -u RER_DEPLOY_CONTROL RER_DEPLOY_TRUST=operator-trusted');
 const start = `${docker ? `${docker} Or, i` : 'I'}f you trust this checkout's code and its installed dependencies, run it once in operator-trusted mode instead:`;
 error.message = `${error.message}\n\n${start}\n\n  ${trusted}`;
 error.nextSteps = {trusted};
 return error;
}
