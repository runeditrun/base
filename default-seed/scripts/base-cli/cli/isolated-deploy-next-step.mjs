import { lstat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';
import { parseJsonc } from '../modules/deploy-kit/jsonc.mjs';
import { ownerWorkerName } from '../modules/deploy-kit/owner.mjs';
import { publicWorkerName } from '../modules/deploy-kit/public-worker.mjs';
import { validateLimits } from '../modules/deploy-kit/validation.mjs';
import { readDeployDeclaration } from './deploy-declaration.mjs';
import { deployGuide, deployPermissions } from './deploy-needs.mjs';
import { refuse } from './errors.mjs';
import { lockedPackages } from './isolated-build-lock.mjs';
import { committedSourceSize, maxSource } from './isolated-build-source.mjs';
import { checkIsolatedTurnstile, isolationBlocker } from './isolated-deploy-controller-authority.mjs';
import { rerInvocation } from './shared.mjs';
import { runningVersion } from './version.mjs';

// The exact commands an operator copies after a deploy refuses for want of a deploy mode. They are built from
// caller input, Git metadata and the checkout's files read as bounded data; nothing here loads or runs project code.

const guide = 'https://github.com/runeditrun/base/blob/main/global/README.md';
const tokenPage = 'https://dash.cloudflare.com/profile/api-tokens';
const sh = value => /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
const inside = (root, path) => { const part = relative(root, path); return part === '' || !part.startsWith('..') && !isAbsolute(part); };
const MiB = 1024 * 1024;

async function checkoutRoot(cwd) {
 let dir = await realpath(cwd);
 while (!(await lstat(join(dir, '.git')).catch(() => undefined))) {
  const parent = dirname(dir);
  if (parent === dir) return;
  dir = parent;
 }
 return dir;
}

// The caller's own deploy, repeated with --cwd made absolute. `deploy(setting, extra)` runs it with `setting` in its
// environment and `extra` flags; --dry-run and --env-file are taken out so each printed line states its own.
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
 let envFile;
 for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '--cwd') { i++; continue; }
  if (argv[i] === '--env-file') { envFile = resolve(argv[i + 1] ?? ''); i++; continue; }
  if (argv[i] === '--dry-run') continue;
  args.push(sh(argv[i]));
 }
 const deploy = (setting, extra = []) => prefix + [setting, launcher, 'deploy', ...(root ? ['--cwd', sh(root)] : []), ...extra, ...args].filter(Boolean).join(' ');
 return {root, checkout, deploy, envFile, dryRun:Boolean(options.dryRun), environment:options.environment ?? 'production'};
}

const json = async path => JSON.parse(String(await regularBytes(path, 1024 * 1024)));
const text = async path => String(await regularBytes(path, 1024 * 1024));

// The checkout's adapter, read as text: isolation builds only through rer's public ownerDeploy with a literal owner hook,
// or with Base's default one (operatorInstaller's, which the adapter leaves alone: no owner or hooks of its own).
async function adapterSource(root) {
 const adapter = (await json(join(root, 'OPERATIONS.json')))?.seedContract?.adapter;
 if (typeof adapter !== 'string' || isAbsolute(adapter) || adapter.split('/').includes('..')) return;
 return text(join(root, adapter));
}

// Whether the adapter's deploy hook builds through ownerDeploy: called in the adapter itself (directly or inside a
// wrapper defined there, as Mango's deploy() is), or in the checkout module that the hook named by `deploy:` is imported
// from (Pencil's pencilDeploy in scripts/installer/deploy.mjs). Only that module is read, as text: rer's own modules,
// which call ownerDeploy themselves, are never taken for the seed's hook. The isolated guest runs the wrapper and
// refuses at build when it does not return the ownerDeploy preparation.
async function wrapsOwnerDeploy(root, adapter, source) {
 const calls = text => /\bownerDeploy\s*\(/.test(text);
 if (calls(source)) return true;
 const hook = /\bdeploy\s*:\s*([A-Za-z_$][\w$]*)\s*\(/.exec(source)?.[1];
 for (const [, names, specifier] of source.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
  if (!hook || !names.split(',').some(name => name.trim().split(/\s+as\s+/).pop() === hook)) continue;
  const file = resolve(dirname(resolve(root, adapter)), specifier);
  return !relative(root, file).startsWith('..') && calls(await text(file).catch(() => ''));
 }
 return false;
}

// The owner hook is the guest's: a literal whose path defaults to /auth/bootstrap.
async function declarativeOwner(root) {
 const source = await adapterSource(root);
 if (!source || !await wrapsOwnerDeploy(root, (await json(join(root, 'OPERATIONS.json'))).seedContract.adapter, source)) return;
 if (/\bimport\s*\{[^}]*\boperatorInstaller\b[^}]*\}\s*from\s*['"]@runeditrun\/rer\/operator-installer['"]/.test(source)
  && /\boperatorInstaller\s*\(/.test(source) && !/\b(?:owner|hooks)\s*:/.test(source)) return {ownerPath:'/auth/bootstrap', returnTo:'/'};
 const owner = /\bowner\s*:\s*\{([^{}]*)\}/g;
 for (const [, body] of source.matchAll(owner)) {
  if (/=>|\bfunction\b|\.\.\./.test(body)) continue;
  const route = key => new RegExp(`\\b${key}\\s*:\\s*(?:['"](\\/[A-Za-z0-9_~/-]*)['"])?`).exec(body);
  const [path, returnTo] = [route('path'), route('returnTo')];
  // A route the text cannot read as a literal path is left to the guest, which refuses one that is not a string.
  if ([path, returnTo].some(match => match && !match[1])) continue;
  return {ownerPath:path?.[1] ?? '/auth/bootstrap', returnTo:returnTo?.[1] ?? '/'};
 }
}

// A release without a root deploy.json may name its declaration in its adapter (deployDeclaration). Read as data,
// for its secrets and the token permissions; the isolated controller still approves only a root deploy.json.
async function adapterDeclaration(root) {
 const adapter = (await json(join(root, 'OPERATIONS.json')))?.seedContract?.adapter;
 if (typeof adapter !== 'string' || isAbsolute(adapter) || adapter.split('/').includes('..')) return;
 const name = /\bdeployDeclaration\s*:\s*['"]([\w-]+(?:\/[\w-]+)*\.json)['"]/.exec(await text(join(root, adapter)))?.[1];
 return name && json(join(root, name));
}

// The environment name the checkout's installer reads the owner's display name from (its input.names.name, else
// rer's displayName). A deploy in operator-trusted mode asks for it before uploading; a seed without the field ignores it.
async function ownerNameKey(root) {
 const adapter = (await json(join(root, 'OPERATIONS.json')))?.seedContract?.adapter;
 if (typeof adapter !== 'string' || isAbsolute(adapter) || adapter.split('/').includes('..')) return 'displayName';
 const source = await text(join(root, adapter));
 return /\bnames\s*:\s*\{[^{}]*\bname\s*:\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/.exec(source)?.[1] ?? 'displayName';
}

// Why isolation would refuse this checkout, judged before any build: the controller's own declaration checks,
// then the isolated build's package manager and lockfile, its source export and limits, and the hook shape.
// Undefined when it can take it.
async function blockerFor(root, declaration, setup, claim, owner) {
 const declared = isolationBlocker(declaration, claim, setup?.dependencies ?? []);
 if (declared) return declared.reason;
 const manager = (await json(join(root, 'package.json')).catch(() => ({})))?.packageManager ?? 'no pinned package manager';
 if (!/^pnpm@10\.12\.4(?:\+sha\d+\.[a-f0-9]+)?$/.test(manager)) return `it uses ${String(manager).split('+')[0]}, and the isolated build runs pnpm 10.12.4`;
 // The isolated install fetches only exact public npm registry versions (Balm's xlsx comes from its vendor's CDN).
 try { lockedPackages(String(await regularBytes(join(root, 'pnpm-lock.yaml'), 4 * MiB))); }
 catch { return 'its pnpm-lock.yaml has a package the isolated build cannot install, which takes only exact public npm registry versions'; }
 const source = await committedSourceSize(root).catch(() => undefined);
 if (!source) return 'its committed source could not be measured from Git';
 if (!source.fits) return `its committed source is ${(source.bytes / MiB).toFixed(1)} MiB, over the isolated build's ${maxSource / MiB} MiB limit`;
 if (source.dropped) return `its committed folder ${source.dropped} is left out of the isolated build, which never copies a folder named like a secret file`;
 if (!owner) return 'its deploy hook is not rer\'s ownerDeploy with a declarative owner bootstrap, which the isolated build requires';
 if (/\bdeployPolicy\s*:/.test(await adapterSource(root).catch(() => '') ?? '')) return 'its adapter declares a deployPolicy, which the isolated build cannot run';
}

const named = name => typeof name === 'string' && /^[A-Z][A-Z0-9_]*$/.test(name);

// Secrets an operator makes up rather than looks up: the release only needs them long and random.
const randomSecret = name => /(?:^|_)(?:SESSION_SECRET|SETUP_TOKEN|SIGNING_KEY|HASH_SALT)$/.test(name);
// A second Cloudflare account for a release's own separate controller job; rer deploy itself uses CLOUDFLARE_*.
const ownCloudflare = name => /^CF_[A-Z0-9_]*(?:ACCOUNT_ID|API_TOKEN)$/.test(name);
// The release's own name for the environment it deploys to, which is the one this deploy targets.
const deployEnvironment = name => /_DEPLOY_ENV(?:IRONMENT)?$/.test(name);

// The values the operator supplies: the Cloudflare account and token, each required secret the setup neither generates
// nor marks optional, and, for a release with its own deploy hook, the inputs its OPERATIONS.json documents. Each entry
// is [name, description, guide, preset value, optional].
function operatorInputs({declaration, setup, claim, operations, owner, environment}) {
 const fields = Array.isArray(setup?.fields) ? setup.fields : [];
 const field = name => fields.find(item => item?.name === name);
 const generated = name => field(name)?.generate || name === claim?.tokenField;
 const supplied = name => generated(name) || field(name)?.required === false;
 const secrets = Array.isArray(declaration.secrets) ? declaration.secrets : [];
 const required = secrets.filter(item => item && !item.optional).map(item => item.environment ?? item.binding).filter(name => named(name) && !supplied(name));
 const sources = operations?.environmentSources && typeof operations.environmentSources === 'object' ? operations.environmentSources : {};
 const set = new Set([declaration.originVar, declaration.publicOriginSetting, ...Object.keys(declaration.vars ?? {})]);
 const documented = owner ? [] : (Array.isArray(operations?.requiredEnvironment) ? operations.requiredEnvironment : [])
  .filter(name => named(name) && typeof sources[name] === 'string' && !/^generate\b/i.test(sources[name]) && !generated(name) && !set.has(name) && !/^(?:RER_|CLOUDFLARE_)/.test(name));
 const guide = deployGuide(declaration);
 const secretFor = name => secrets.find(item => item?.environment === name)?.binding ?? name;
 const documentedAs = name => typeof sources[name] === 'string' ? sources[name].replace(/^Deploy guide step \d+:\s*/i, '').slice(0, 160) : undefined;
 const what = name => name === claim?.emailField || secretFor(name) === claim?.emailField ? 'the owner\'s email address'
  : randomSecret(secretFor(name)) ? 'a long random value, such as the output of openssl rand -hex 32'
  : deployEnvironment(name) ? `${environment}, the environment this deploy targets`
  : ownCloudflare(name) ? `optional: leave it empty for rer deploy, which uses CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN${documentedAs(name) ? ` (${documentedAs(name)})` : ''}`
  : documentedAs(name) ?? field(name)?.label ?? 'a required setting';
 return [
  ['CLOUDFLARE_ACCOUNT_ID', 'your Cloudflare account ID'],
  ['CLOUDFLARE_API_TOKEN', `an account API token from ${tokenPage} with ${deployPermissions(declaration).join(', ')}`],
  ...[...new Set([...(named(claim?.emailField) ? [claim.emailField] : []), ...required, ...documented])].map(name => [name, what(name)]),
 ].map(([name, description]) => [name, description, guide, deployEnvironment(name) ? environment : undefined, ownCloudflare(name)]);
}

// Everything the plan needs for this checkout's own installation: its target, route and the operator's inputs.
async function inspect(root, environment) {
 // A release without a root deploy.json still deploys through its own hook in operator-trusted mode.
 const raw = await json(join(root, 'deploy.json')).catch(() => undefined);
 const declaration = raw ? await readDeployDeclaration(root, 'deploy.json', {environment}).then(({value}) => value, () => raw) : await adapterDeclaration(root).catch(() => undefined) ?? {};
 const setup = await json(join(root, 'rer-setup.json')).catch(() => ({}));
 const operations = await json(join(root, 'OPERATIONS.json')).catch(() => undefined);
 if (!raw && !operations) throw Error('no deploy declaration');
 const project = raw ? declaration?.project : operations?.project;
 const worker = ownerWorkerName(project, environment);
 const claim = (setup?.steps ?? []).find(step => step?.type === 'owner-claim');
 const owner = await declarativeOwner(root).catch(() => undefined);
 const target = {project, environment, worker, ownerPath:owner?.ownerPath ?? '/auth/bootstrap', returnTo:owner?.returnTo ?? '/', mailOffSignIn:'rer signin'};
 // A companion public Worker is approved by name beside the app Worker.
 // An invalid declaration is left to the controller, which names what is wrong with it.
 if (declaration.publicWorker !== undefined) try { target.publicWorker = publicWorkerName(worker, environment, declaration.publicWorker?.suffix); } catch { /* refused at deploy */ }
 for (const name of ['wrangler.jsonc', 'wrangler.json']) {
  const config = await regularBytes(join(root, name), 1024 * 1024).then(bytes => parseJsonc(String(bytes)), () => undefined);
  if (config === undefined) continue;
  if (config?.limits !== undefined) { validateLimits(config.limits); target.limits = config.limits; }
  break;
 }
 const secrets = Array.isArray(declaration.secrets) ? declaration.secrets : [];
 const mailOff = [...secrets.flatMap(item => [item?.binding, item?.environment]), ...Object.keys(declaration.vars ?? {}), ...(setup?.fields ?? []).map(item => item?.name)].includes('MAIL_PROVIDER');
 // Mail off is MAIL_PROVIDER=none, written under every name the release reads it from (Pencil's PENCIL_MAIL_PROVIDER).
 const mailSettings = mailOff ? [...new Set([...secrets.filter(item => item?.binding === 'MAIL_PROVIDER').map(item => item.environment).filter(named), 'MAIL_PROVIDER'])] : [];
 const blocker = raw ? await blockerFor(root, declaration, setup, claim, owner) : 'it has no root deploy.json, which the isolated controller approves';
 // With outbound mail off (MAIL_PROVIDER=none), the mail provider's sender and keys are not asked for.
 const mailInput = name => /^MAIL_|^(?:SENDGRID|RESEND|MAILGUN|POSTMARK)_/.test(name) || mailSettings.includes(name);
 const inputs = operatorInputs({declaration, setup, claim, operations, owner, environment}).filter(([name]) => !mailOff || !mailInput(name));
 return {target, inputs, mailOff, mailSettings, turnstile:declaration.turnstile, guide:deployGuide(declaration), blocker, ownerName:await ownerNameKey(root).catch(() => 'displayName')};
}

// Whether this run already belongs to someone else's choice of isolated deploy: a Business grant (rer business run,
// managed hosting), a caller-chosen control folder, or an expected deploy. There rer prints no operator-trusted command
// at all: trusting the checkout is not this agent's choice to make.
const callerBound = options => Boolean(options.expectRelease) || ['RER_DEPLOY_EXPECTED', 'RER_DEPLOY_CONTROL', 'RER_BUSINESS_GRANT'].some(name => process.env[name] !== undefined);
const report = 'Nothing in this run can deploy it; report this to whoever runs this deploy.';

// The refusal for a plain `rer deploy`: the route this checkout can take, with every input it asks for.
export async function controlRequired(argv, options) {
 const lead = 'Isolated deploy requires RER_DEPLOY_CONTROL to name an absolute, operator-owned directory outside the source checkout. Nothing was built or uploaded.';
 const {root, checkout, deploy, envFile, dryRun, environment} = await context(argv, options).catch(() => ({}));
 const trustedOffered = checkout && !callerBound(options);
 const plan = !options.site && root ? await inspect(root, environment).catch(() => undefined) : undefined;
 if (!options.remove) checkIsolatedTurnstile(plan?.turnstile);
 if (!plan) {
  const trusted = trustedOffered && deploy('RER_DEPLOY_TRUST=operator-trusted', [...(envFile ? ['--env-file', sh(envFile)] : []), ...(dryRun ? ['--dry-run'] : [])]);
  const anchor = options.site ? '#isolated-static-site-deployment' : '#isolated-worker-deployment';
  const missing = options.site ? '' : root ? `\n\nNo readable deploy.json and rer-setup.json were found in ${root}. Run this from the checkout you want to deploy, or pass --cwd with its path.` : '';
  return Object.assign(refuse(`${lead}${missing}\n\nIsolated deploy instructions: ${guide}${anchor}${trusted ? `\n\nTo deploy code you trust, with its installed dependencies, run it once in operator-trusted mode instead:\n\n  ${trusted}` : ''}`), {nextSteps:{...(trusted ? {trusted} : {})}});
 }
 const {target, inputs, mailOff, mailSettings, guide:projectGuide, blocker, ownerName} = plan;
 const control = join(homedir(), '.rer', 'deploy-control', target.worker);
 const settings = envFile ?? join(control, 'settings.env');
 const isolated = !blocker;
 if (!isolated && !trustedOffered) return Object.assign(refuse(`${lead}\n\nThis release cannot deploy isolated yet: ${blocker}. ${report}`), {nextSteps:{route:'none', isolationUnavailable:blocker}});
 // Under a Business grant the run's lease, not the operator's own keys, reaches Cloudflare.
 const asked = process.env.RER_BUSINESS_GRANT !== undefined ? inputs.filter(([name]) => !name.startsWith('CLOUDFLARE_')) : inputs;
 const lines = [...asked.map(([name, , , value]) => `${name}=${value ?? ''}`), ...mailSettings.map(name => `${name}=none`)];
 const mailLine = `${mailSettings.map(name => `${name}=none`).join(' and ')} ${mailSettings.length > 1 ? 'deploy' : 'deploys'} with outbound mail off; the owner signs in with rer signin.`;
 const files = [
  ...(isolated ? [`cp ${sh(join(root, 'deploy.json'))} ${sh(join(root, 'rer-setup.json'))} ${sh(control + '/')}`, `printf '%s\\n' ${sh(JSON.stringify(target))} > ${sh(join(control, 'target.json'))}`] : []),
  ...(envFile ? [] : [`printf '%s\\n' ${lines.map(sh).join(' ')} > ${sh(settings)}`]),
 ];
 const prepare = `(umask 077 && mkdir -p ${sh(control)}${files.map(command => ` && ${command}`).join('')})`;
 const fill = `${envFile ? `Make sure ${settings} sets` : `Then put your values after each = in ${settings}:`}\n${asked.map(([name, what]) => `  - ${name}: ${what}`).join('\n')}${projectGuide ? `\nThis project's deploy guide explains each: ${projectGuide}` : ''}${mailOff && !envFile ? `\n${mailLine}` : ''}`;
 const run = setting => [deploy(setting, ['--env-file', sh(settings), '--dry-run']), deploy(setting, ['--env-file', sh(settings)])];
 const trustedSetting = `${isolated ? 'env -u RER_DEPLOY_CONTROL ' : ''}RER_DEPLOY_TRUST=operator-trusted ${ownerName}=Owner`;
 const trusted = trustedOffered ? run(trustedSetting) : undefined;
 const opened = 'The deploy prints the app\'s address and claims it for the owner; open that address to use it.';
 const body = isolated ? [
  'This checkout can deploy isolated, the default for code you did not write (needs Docker). Make its private deploy folder, which approves the checkout\'s deploy files:',
  `  ${prepare}`,
  fill,
  'Check the plan, then deploy:',
  run(`RER_DEPLOY_CONTROL=${sh(control)}`).map(line => `  ${line}`).join('\n'),
  opened,
  ...(trusted ? [`To deploy your own code with your own Cloudflare access without isolation, use the same settings in operator-trusted mode instead (secret changes need this mode; ${ownerName}=Owner is the owner's display name):`, `  ${trusted[1]}`] : []),
 ] : [
  `Isolation is not offered for this release: ${blocker}. To deploy it as the operator of your own code with your own Cloudflare access, make a private settings file outside the checkout:`,
  `  ${prepare}`,
  fill,
  `Check the plan, then deploy, in operator-trusted mode for these two invocations only. ${ownerName}=Owner is the owner's display name; put theirs in its place:`,
  trusted.map(line => `  ${line}`).join('\n'),
  opened,
 ];
 return Object.assign(refuse([lead, ...body, `Deploy instructions: ${guide}#isolated-worker-deployment`].join('\n\n')),
  {nextSteps:{route:isolated ? 'isolated' : 'operator-trusted', ...(blocker ? {isolationUnavailable:blocker} : {}), prepare, settings,
   inputs:asked.map(([name]) => name), ...(asked.some(item => item[4]) ? {optional:asked.filter(item => item[4]).map(([name]) => name)} : {}), ...(isolated ? {control, isolated:run(`RER_DEPLOY_CONTROL=${sh(control)}`)} : {}), ...(trusted ? {trusted} : {})}});
}

// Appended to a refusal that only the operator-trusted mode can get past.
export async function trustedNextStep(error, argv, options) {
 const docker = error.dockerUnavailable ? 'Start Docker Engine and rerun the same command.' : '';
 const {checkout, deploy, envFile, dryRun} = await context(argv, options).catch(() => ({}));
 if (callerBound(options)) {
  error.message = `${error.message}\n\n${docker || `This release cannot deploy isolated yet. ${report}`}`;
  return error;
 }
 if (!checkout) {
  if (docker) error.message = `${error.message}\n\n${docker}`;
  return error;
 }
 const trusted = deploy('env -u RER_DEPLOY_CONTROL RER_DEPLOY_TRUST=operator-trusted', [...(envFile ? ['--env-file', sh(envFile)] : []), ...(dryRun ? ['--dry-run'] : [])]);
 const start = `${docker ? `${docker} Or, i` : 'I'}f you trust this checkout's code and its installed dependencies, run it once in operator-trusted mode instead:`;
 error.message = `${error.message}\n\n${start}\n\n  ${trusted}`;
 error.nextSteps = {trusted:[trusted]};
 return error;
}
