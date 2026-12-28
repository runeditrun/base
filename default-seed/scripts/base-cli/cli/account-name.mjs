import { createInterface } from 'node:readline/promises';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checksFirstDeployAnswers } from './deploy-answer-preflight.mjs';
import { cloudflareCredentials } from './deploy-needs.mjs';
import { deployAgain, withDeployEnvironment } from './deploy-inputs.mjs';
import { hookState } from './deploy-hook-record.mjs';
import { installationName } from './deploy-mail-sender-name.mjs';
import { readDeployBrand } from './deploy-brand.mjs';
import { usesOwnerKit } from './deploy-outcome.mjs';
import { workersScopeMessage } from './deploy-secret-error.mjs';
import { RerError } from './errors.mjs';
import { rerHome } from './rer-home.mjs';
import { companyFields, seedName } from './seed-defaults.mjs';
import { savedSetupAnswers } from './setup-answers.mjs';
import { shared } from './shared.mjs';
import { accountName, accountNameTaken, proposedAccountNames, registerAccountName } from '../modules/deploy-kit/account-name.mjs';
import { loginCredentials } from '../modules/deploy-kit/cloudflare-login.mjs';
import { cloudflare } from '../modules/deploy-kit/provider.mjs';
import { providerFailure } from '../modules/deploy-kit/diagnostics.mjs';
import { ownerStateTarget, withScopeHints, workerSettings } from '../modules/deploy-kit/owner.mjs';
import { publicOrigin } from '../modules/deploy-kit/public-origin.mjs';
import { accountNameRule, hash } from '../modules/deploy-kit/validation.mjs';

// A brand-new Cloudflare account has no workers.dev name, and a tool's first address needs one. A deploy settles that
// before it queues, builds or creates anything: at a terminal it proposes a name and asks, elsewhere it stops with the
// exact command. An account that has a name keeps it, whatever name was asked for.
export async function settleAccountName(project, options, out, { terminal = asksHere(options), ask = askTerminal, sleep } = {}) {
 if (typeof project.adapter?.deploy !== 'function' || !checksFirstDeployAnswers(options)) return;
 // The bounded workflow re-enters rer after this step has run in the command that started it.
 if (process.env.RER_BOUNDED_OUTPUT === '1') return;
 // What is thrown inside is redacted against the --env-file; a proposed name is public and is said outside it.
 const refusal = await withDeployEnvironment(project, options, undefined, async (_redaction, _callerEnv, declared) => {
  const env = { ...process.env, ...loginCredentials(process.env) };
  if (!declared.declaration || cloudflareCredentials.some(name => !env[name]?.trim())) return;
  const need = await missingName(project, options, declared.declaration, env);
  if (!need) return;
  if (need.held) return note(out, options, { name: need.held, registered: false, asked: options.workersDevName });
  return registerName({ project, options, out, declared, terminal, ask, sleep, ...need });
 });
 if (refusal) throw refusal;
}

const asksHere = options => Boolean(process.stdin.isTTY && process.stderr.isTTY && !options.json && !options.nonInteractive);

// Undefined when this deploy needs nothing here, including every failure to look: the deploy itself reads the account
// again and reports what it cannot read.
async function missingName({ root, adapter }, options, declaration, env) {
 const given = options.workersDevName, environment = options.environment ?? 'production';
 if (declaration.workersDev === false) return;
 try {
  const api = withScopeHints(cloudflare({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN }));
  const statePath = join(root, await hookState(root, environment) ?? join('.rer', 'deploy', `${environment}.json`));
  const target = await ownerStateTarget(api, { project: declaration.project, environment, statePath });
  if (target.origin && !given) return;
  const held = await accountName(api);
  if (held !== null) return given ? { held } : undefined;
  // A hook with an upload of its own can serve from the owner's domain alone, and an update of one does.
  if (!given && !usesOwnerKit(adapter) && (publicOrigin(declaration, process.env) || await workerSettings(api, target.worker) !== null)) return;
  return { api, worker: target.worker };
 } catch { return; }
}

async function registerName({ project, options, out, declared, terminal, ask, sleep, api, worker }) {
 const names = proposedAccountNames(await companyName(project, options, declared), api.accountId), tried = new Set();
 const proposal = async () => {
  for (const name of names) if (!tried.has(name)) { if (await accountNameTaken(api, name) !== true) return name; tried.add(name); }
  return undefined;
 };
 const command = name => `${deployAgain(options)} --workers-dev-name ${name ?? 'NAME'}`;
 let wanted = options.workersDevName, said;
 for (;;) {
  if (!wanted) {
   const name = await proposal();
   if (!terminal) return needed(said ?? opening(worker), name, command(name));
   out.progress(`${said ?? opening(worker)}\n`);
   const answer = await ask(name ? `Name for this account, or Enter for ${name} (Ctrl-C stops): ` : 'Name for this account (Ctrl-C stops): ');
   if (answer === undefined) return needed('No name was chosen, so the deploy stopped.', name, command(name));
   wanted = answer.trim().toLowerCase().replace(/\.workers\.dev$/, '') || name;
   if (!wanted) continue;
  }
  if (!accountNameRule.test(wanted)) { said = `${JSON.stringify(wanted.slice(0, 80))} cannot be a workers.dev name: ${rule}.`; wanted = undefined; continue; }
  let result;
  try { result = await oneAtATime(api.accountId, () => registerAccountName(api, wanted, { sleep })); }
  catch (error) { return refused(error, wanted, command(wanted)); }
  if (!result.taken) return note(out, options, { ...result, asked: wanted });
  said = `Another Cloudflare account already has ${wanted}.workers.dev. Nothing was registered.`;
  // The word they chose comes first in what is proposed next, with the account's mark.
  tried.add(wanted); names.unshift(...proposedAccountNames(wanted, api.accountId)); wanted = undefined;
 }
}

const rule = 'lowercase letters, digits and hyphens, at most 63, no hyphen first or last';
const opening = worker => `This Cloudflare account has no workers.dev name yet, which is normal for a new account. The tool needs one for its address: https://${worker}.NAME.workers.dev. One name serves the whole account, everybody who gets an address sees it, and changing it later moves every address.`;

function needed(reason, name, command) {
 return Object.assign(new RerError('workers_subdomain_missing', `${reason} Nothing was built or created.
${name ? `To register ${name} and go on with the deploy` : 'To register one and go on with the deploy, with your own word for NAME'}, run:
  ${command}
${name ? `Another name works as well (${rule}). ` : `A name takes ${rule}. `}You can also choose it in the Cloudflare dashboard under Workers & Pages, then deploy again.`, 3), { nextSteps: [command] });
}

function refused(error, name, command) {
 if (error.message === 'workers-subdomain-unconfirmed') return Object.assign(new RerError('workers_subdomain_unconfirmed', `Cloudflare did not confirm the workers.dev name ${name}, and this account still shows none. Nothing was built or created. Run this again in a minute; it reads the account first and never replaces a name:\n  ${command}`, 1), { nextSteps: [command] });
 const reason = workersScopeMessage(error) ?? providerFailure(error) ?? error.message;
 return new RerError('workers_subdomain_refused', `Cloudflare did not register the workers.dev name ${name}: ${reason.replace(/\.$/, '')}. Nothing was built or created. After resolving that, run:\n  ${command}`, 1);
}

// Which name the account has is said once, where it was registered or where another one was asked for.
function note(out, options, { name, registered, asked }) {
 const message = registered ? `Registered ${name}.workers.dev for this Cloudflare account. Every tool in it answers under that name. A new name can take a few minutes to answer; the deploy waits for it.`
  : name === asked ? `This Cloudflare account already has the workers.dev name ${name}.`
  : `This Cloudflare account already has the workers.dev name ${name}, and rer keeps it: a change would move every address in the account. ${asked} was not registered.`;
 if (options.json) out.event('workers-dev-name', { name, registered, message }); else out.progress(`${message}\n`);
}

// Two deploys on this computer: the second waits, then finds the name the first one registered.
async function oneAtATime(accountId, run) {
 const directory = join(rerHome(), 'deploy');
 await mkdir(directory, { recursive: true, mode: 0o700 });
 const { fileOperation } = await shared('local/operation.mjs');
 const until = Date.now() + 90000;
 const lock = await fileOperation(join(directory, `account-name-${hash(accountId).slice(0, 16)}.lock`), undefined, async () => {
  if (Date.now() > until) return new Error('workers-subdomain-unconfirmed');
  await new Promise(resolve => setTimeout(resolve, 250));
 });
 try { return await run(); } finally { await lock.release(); }
}

// The company's own name, from where a deploy already reads it. The seed's name is not the company's.
async function companyName({ root }, options, { setupManifest }) {
 try {
  const fields = (await companyFields(setupManifest?.fields ?? [])).filter(({ role }) => role === 'name').map(({ field }) => field), names = fields.map(field => field.name);
  const saved = names.length ? await savedSetupAnswers({ root }, { safeKeys: names }) ?? {} : {}, plain = value => String(value ?? '').trim().toLowerCase();
  const own = [await seedName(root), ...fields.map(field => field.default)].map(plain);
  return [(await readDeployBrand(root, options.envFile))?.name, ...names.flatMap(name => [process.env[name], saved[name]]), await installationName(root)]
   .find(name => plain(name) && !own.includes(plain(name)));
 } catch { return undefined; }
}

async function askTerminal(question) {
 const terminal = createInterface({ input: process.stdin, output: process.stderr });
 const closed = new Promise(resolve => terminal.once('close', () => resolve(undefined)));
 try { return await Promise.race([terminal.question(question), closed]); }
 finally { terminal.close(); }
}
