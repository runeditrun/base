import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

// A checkout whose rer predates `rer cloudflare` runs its own deploy script, or signs an owner in, with the credentials
// in its environment only. When the caller gave none, that is this computer's own login, for this one command: the
// account is chosen by the same rules, and the pinned rer treats the token as one the owner set by hand.
export async function handLogin(target, args, selected) {
 if (!['deploy', 'signin'].includes(args[0]) || args.includes('--help')) return;
 const cli = selected.mode === 'vendored' ? join(target.root, 'scripts/base-cli') : dirname(dirname(selected.entry));
 if (existsSync(join(cli, 'modules/deploy-kit/cloudflare-login.mjs'))) return;
 const { parse } = await import('../../cli/parse.mjs');
 let options;
 // The pin says what is wrong with a command it does not take.
 try { options = parse(args, target.root); } catch { return; }
 const { withOwnerLogin } = await import('../../cli/deploy-inputs.mjs'), { resolveProject } = await import('../../cli/project.mjs');
 const { currentLogin, loginCredentials } = await import('../../modules/deploy-kit/cloudflare-login.mjs');
 const out = (await import('../../cli/output.mjs')).output(options);
 try {
  await withOwnerLogin(await resolveProject(target.root), options, out, async () => {
   if (!currentLogin()) return;
   Object.assign(process.env, loginCredentials(process.env));
   out.progress('The rer this tool pins cannot renew that login by itself. Should the deploy stop because it ended, run the same command again.\n');
  });
 } catch (error) {
  if (error.exitCode === undefined) throw error;
  out.error(error);
  out.result(false, error.exitCode);
  process.exitCode = error.exitCode;
  return true;
 }
}
