import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { recordedDeployments } from './deployment-record.mjs';
import { refuse, RerError } from './errors.mjs';
import { rerInvocation } from './shared.mjs';
import { cloudflareLogin, currentLogin, withLogin } from '../modules/deploy-kit/cloudflare-login.mjs';

// The owner's own Cloudflare login on this computer: the one the checkout's Wrangler holds (`rer cloudflare --login`,
// or `wrangler login` for whoever used it before). rer asks Wrangler for the token when a command needs it, keeps it
// in memory for that command, and stores no key of its own.

// Any of these in the environment or an --env-file is the caller's own choice of credential, and wins.
const given = ['CLOUDFLARE_API_TOKEN', 'CF_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CF_API_KEY'];
export const loginCommand = () => `${rerInvocation()} cloudflare --login`;

/** The Wrangler this checkout installs, or undefined. */
export async function checkoutWrangler(root) {
 let manifest;
 try { manifest = createRequire(join(root, 'package.json')).resolve('wrangler/package.json'); }
 catch { return undefined; }
 return join(dirname(manifest), JSON.parse(await readFile(manifest, 'utf8')).bin.wrangler);
}

// Wrangler reads its own login here, never a credential of the environment. Under a folder home the login is that
// folder's: <home>/config/.wrangler/config/default.toml, whatever HOME and XDG_CONFIG_HOME the caller has. Wrangler takes
// a .wrangler in HOME before the one in XDG_CONFIG_HOME, so both name the same folder.
export const wranglerEnvironment = () => {
 const config = process.env.RER_HOME && join(process.env.RER_HOME, 'config');
 return {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE|CF)_/.test(name))),
  ...(config ? { HOME: config, XDG_CONFIG_HOME: config } : {}),
  WRANGLER_SEND_METRICS: 'false', WRANGLER_WRITE_LOGS: 'false', NO_COLOR: '1',
 };
};

/** `{ token }`, or `{ reason }` in words when this computer has no login rer can use. */
export async function readLogin(root) {
 const wrangler = await checkoutWrangler(root);
 if (!wrangler) return { reason: `Wrangler is not installed in this checkout; ${rerInvocation()} install adds it` };
 const { stdout, stderr } = await new Promise(resolve => execFile(process.execPath, [wrangler, 'auth', 'token', '--json'],
  { cwd: root, env: wranglerEnvironment(), timeout: 60000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => resolve({ stdout, stderr })));
 let answer;
 try { answer = JSON.parse(stdout); } catch {}
 // A key a checkout's own .env gives Wrangler is not the owner's login.
 if (answer?.type === 'oauth' && typeof answer.token === 'string' && /^\S+$/.test(answer.token)) return { token: answer.token };
 if (/not logged in/i.test(stderr)) return { reason: `Nobody is signed in to Cloudflare ${process.env.RER_HOME ? `in this folder's own rer home, ${process.env.RER_HOME}` : 'on this computer'}` };
 return { reason: 'This checkout\'s Wrangler gives no Cloudflare login (one from the 4.119 series or later can)' };
}

const plain = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 100);
export const accountLine = ({ id, name }) => `${name || 'unnamed'} (${id})`;

/** Every account the login can act for: `[{ id, name }]`. */
export async function loginAccounts(token) {
 const accounts = [];
 for (let page = 1; ; page++) {
  let response, body;
  try {
   response = await fetch(`https://api.cloudflare.com/client/v4/accounts?page=${page}&per_page=50`, { redirect: 'error', signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${token}` } });
   body = await response.json();
  } catch (error) { throw new RerError('command_failed', `Cloudflare did not say which accounts this computer's login can use (${response ? `HTTP ${response.status}` : plain(error.cause?.code ?? error.name)}). Nothing was changed. Try again.`, 1); }
  if (!response.ok || body?.success !== true || !Array.isArray(body.result)) throw refuse(`Cloudflare refused to list the accounts of this computer's login (HTTP ${response.status}). Run ${rerInvocation()} cloudflare --logout, then ${loginCommand()}. Nothing was changed.`);
  accounts.push(...body.result.filter(item => /^[a-f0-9]{32}$/i.test(item?.id ?? '')).map(item => ({ id: item.id, name: plain(item.name) })));
  if (page >= (body.result_info?.total_pages ?? 1) || page >= 20) return accounts;
 }
}

/** The account one environment uses: the one the caller names, else the one it was deployed to, else the login's only one. */
export async function chooseAccount(root, environment, accounts, env = process.env) {
 const named = env.CLOUDFLARE_ACCOUNT_ID?.trim();
 const wanted = named || (await recordedDeployments(root)).held.get(environment)?.record.accountId;
 const list = accounts.map(item => `  ${accountLine(item)}`).join('\n');
 if (wanted) {
  const account = accounts.find(item => item.id === wanted);
  if (account) return account;
  throw refuse(`This computer's Cloudflare login cannot use account ${wanted}, ${named ? 'which CLOUDFLARE_ACCOUNT_ID names' : `where this checkout's ${environment} tool runs`}. ${list ? `It can use:\n${list}\n` : ''}To sign in as someone who can, run ${rerInvocation()} cloudflare --logout, then ${loginCommand()}. Nothing was changed.`);
 }
 if (accounts.length === 1) return accounts[0];
 if (!accounts.length) throw refuse(`This computer's Cloudflare login can use no account. Open https://dash.cloudflare.com, make an account, then run the same command again. Nothing was changed.`);
 throw refuse(`This computer's Cloudflare login can use ${accounts.length} accounts, and rer does not choose between them:\n${list}\nAsk the owner which one this tool belongs in, then run the same command again with CLOUDFLARE_ACCOUNT_ID set to its ID. After the first deploy rer remembers it. Nothing was changed.`);
}

/** Runs `action` with the owner's own login when the caller gave no Cloudflare credential and this computer has one.
 * `needed: false` for work that may not touch Cloudflare: a login that cannot serve it is named, and it goes on without. */
export async function withCloudflareLogin(project, options, out, action, { env = process.env, needed = true } = {}) {
 const { root, adapter, profile } = project;
 if (currentLogin() || profile !== 'first-party' || typeof adapter?.deploy !== 'function' || options.platform === 'container' ||
     options.dryRun && !options.remove || env.RER_BUSINESS_GRANT || given.some(name => env[name]?.trim())) return action();
 const { token } = await readLogin(root);
 if (!token) return action();
 let account;
 try { account = await chooseAccount(root, options.environment ?? 'production', await loginAccounts(token), env); }
 catch (error) {
  if (needed || !(error instanceof RerError)) throw error;
  out?.progress(`Going on without this computer's Cloudflare login. ${error.message}\n`);
  return action();
 }
 out?.progress(`Using this computer's own Cloudflare login, account ${accountLine(account)}.\n`);
 const login = cloudflareLogin({ accountId: account.id, token, read: async () => (await readLogin(root)).token });
 try { return await withLogin(login, action); }
 catch (error) {
  if (login.ended && error instanceof RerError) error.message += `\nThis computer's Cloudflare login ended while rer worked. Run ${loginCommand()}, then run the same command again.`;
  throw error;
 }
}
