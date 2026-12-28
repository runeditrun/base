import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { accountLine, checkoutWrangler, chooseAccount, loginAccounts, loginCommand, readLogin, wranglerEnvironment } from './cloudflare-login.mjs';
import { invalid, refuse, RerError } from './errors.mjs';
import { rerInvocation } from './shared.mjs';

// rer cloudflare: the owner's own Cloudflare login on this computer, through the checkout's Wrangler.
export async function cloudflareCommand(project, options, out) {
 const { root } = project, environment = options.environment ?? 'production';
 if (options.login && options.logout) throw invalid('Choose one of --login and --logout.');
 if ((options.device || options.useKeyring) && !options.login) throw invalid('--device and --use-keyring go with --login.');
 // Wrangler's keychain entry is one for the whole computer, and a sealed manager's HOME has no keychain.
 if (options.useKeyring && process.env.RER_HOME) throw invalid(`--use-keyring is not for a folder with its own rer home: the login is kept in ${process.env.RER_HOME}, in a file only you can read, so that every agent of this folder finds it.`);
 const say = line => { if (!options.json) out.human(line); };
 if (options.logout) {
  await wrangler(root, ['logout']);
  say('Signed out of Cloudflare on this computer. Your tools keep running.');
  return { signedIn: false };
 }
 let login = await readLogin(root);
 if (options.login && !login.token) {
  out.progress(`${options.device ? 'Open the address below in any browser and type the code. Cloudflare then asks' : 'Cloudflare asks in your browser'} whether Wrangler, its own command-line tool, may act for you. The key stays on this computer${process.env.RER_HOME ? `, in ${process.env.RER_HOME}` : ''}.\n`);
  await wrangler(root, ['login', ...(options.device ? ['--device', '--browser=false'] : []), ...(options.useKeyring ? ['--use-keyring'] : [])]);
  login = await readLogin(root);
  if (!login.token) throw refuse(`The Cloudflare sign-in did not finish: ${login.reason}. Run ${loginCommand()} again.`);
 }
 if (!login.token) {
  say(`${login.reason}. To sign in, run ${loginCommand()}.`);
  return { signedIn: false, reason: login.reason };
 }
 const accounts = await loginAccounts(login.token);
 say(`Signed in to Cloudflare on this computer. This login can use:\n${accounts.map(item => `  ${accountLine(item)}`).join('\n') || '  no account'}`);
 const pinned = join(root, 'node_modules/@runeditrun/rer');
 if (existsSync(pinned) && !existsSync(join(pinned, 'modules/deploy-kit/cloudflare-login.mjs'))) say(`This checkout pins an older rer, which does not know this login by itself. Deploy with ${rerInvocation()} deploy, not with the pinned one (pnpm exec rer).`);
 let account;
 try { account = await chooseAccount(root, environment, accounts); }
 catch (error) { if (!(error instanceof RerError)) throw error; say(error.message); return { signedIn: true, accounts }; }
 say(`${rerInvocation()} deploy uses ${accountLine(account)} for ${environment}.`);
 return { signedIn: true, accounts, account };
}

// Wrangler talks to the person itself. Its words go to standard error: standard output is this command's own answer.
async function wrangler(root, args) {
 const program = await checkoutWrangler(root);
 if (!program) throw refuse(`Wrangler is not installed in this checkout. Run ${rerInvocation()} install first.`);
 const code = await new Promise((resolve, reject) => spawn(process.execPath, [program, ...args], { cwd: root, env: wranglerEnvironment(), stdio: ['inherit', 2, 2] }).once('error', reject).once('exit', resolve));
 if (code !== 0) throw new RerError('command_failed', `wrangler ${args.join(' ')} did not finish (exit ${code ?? 'none'}). Nothing in your Cloudflare account was changed.`, 1);
}
