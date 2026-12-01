import { declarationFor } from './deploy-command.mjs';
import { deployEnvironment, deployAgain } from './deploy-inputs.mjs';
import { deploymentRecord } from './deployment-record.mjs';
import { invalid, missing, refuse, RerError } from './errors.mjs';
import { shared } from './shared.mjs';
import { settingKinds } from './deploy-settings.mjs';
import { main as owner } from '../modules/deploy-kit/owner-cli.mjs';
import { deployDiagnostic, providerFailure, providerText, ownerTargetFailure } from '../modules/deploy-kit/diagnostics.mjs';
import { workerReplacementRecovery } from '../modules/deploy-kit/owner-settings.mjs';
import { secretChangeMessage } from './deploy-secret-error.mjs';

// rer signin: the owner's way into a hosted install without mail. With the same
// Cloudflare credentials that deployed it, rer writes a one-time grant (only its
// SHA-256) into the deployment's auth D1 and prints the link once to this terminal.
// It never reaches a log, receipt or the deploy record; the Worker admits it only
// for the recorded owner, once, within 15 minutes, and logs its use.
export async function signinCommand(project, options, out, { fetch } = {}) {
 if (options.mail) return (await import('./signin-mail.mjs')).signinMailCommand(project, options, out, { ...(fetch ? { fetch } : {}) });
 if (project.profile !== 'first-party' || typeof project.adapter?.deploy !== 'function') throw refuse('~/.local/bin/rer signin needs a seed with an owner-account deploy declaration.');
 const root = project.root, environment = options.environment ?? 'production', deploy = deployAgain(options);
 const again = deploy.replace('~/.local/bin/rer deploy', '~/.local/bin/rer signin');
 const { path, value: declaration } = await declarationFor(root, project.adapter);
 const state = await deploymentRecord(root, { ...options, verb: 'signin' });
 const { env } = await deployEnvironment({ root, options, declaration, localOnlyKeys: project.adapter.localOnlyKeys ?? [] });
 if (['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'].some(name => !env[name]?.trim())) throw missing('~/.local/bin/rer signin uses the Cloudflare credentials that deployed this environment: set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the environment or an --env-file, then run it again.');
 const { createRedaction } = await shared('redaction.mjs');
 const redaction = createRedaction();
 redaction.addSecrets([...(await settingKinds({ declaration, setupManifest: project.setupManifest })).privateValues(env), env.CLOUDFLARE_ACCOUNT_ID]);
 let result;
 try { result = await owner(['signin', '--declaration', path, '--environment', environment, ...(state ? ['--state', state] : [])], env, { cwd: root, localOnlyKeys: project.adapter.localOnlyKeys ?? [], ...(fetch ? { fetch } : {}), ...(options.json ? {} : {notice:line => out.human(line)}) }); }
 catch (error) { throw failure(error, { environment, deploy, again, adapter: project.adapter, redact: redaction.redact }); }
 const minutes = Math.round((result.expiresAt - Date.now()) / 60000);
 if (!options.json) out.human(`One-time sign-in link for the owner ${result.email}. It works once, only for that owner, and expires in ${minutes} minutes. rer does not save it; open it now:\nRER_OPEN ${result.link}`);
 return { owner: result.email, expiresAt: result.expiresAt, ...(options.json ? { link: result.link } : {}) };
}

function failure(error, { environment, deploy, again, adapter, redact }) {
 if (ownerTargetFailure(error)) return refuse(redact(ownerTargetFailure(error)));
 const code = deployDiagnostic(error, redact)?.code ?? error.message;
 const unsettled = code === 'secret-change-unsettled' && secretChangeMessage(error, deploy, again);
 if (unsettled) return refuse(unsettled);
 if (code === 'missing-owner-receipt') return refuse(`This checkout has no completed rer deployment of the ${environment} environment. Run ~/.local/bin/rer signin from the checkout that deployed it (~/.local/bin/rer deploy --environment ${environment}).`);
 if (code === 'owned-resource-replaced') return refuse(`rer could not verify ownership of the ${environment} Worker (owned-resource-replaced). ${workerReplacementRecovery(deploy)}`);
 if (code === 'owner-signin-unsupported') {
  const path = adapter.signInPath;
  if (path !== undefined && (typeof path !== 'string' || path.length > 2048 || !path.startsWith('/') || path.startsWith('//') || /[\\\s\u0000-\u001f\u007f-\u009f]/u.test(path))) return invalid('The adapter signInPath must be a same-origin browser path such as /login. Correct the seed declaration, then run ~/.local/bin/rer signin again.');
  const destination = new URL(path ?? '/setup', error.origin).href;
  return refuse(redact(`The ${environment} deployment signs owners in through the seed's own sign-in flow. ${path ? `Open ${destination} to sign in.` : `Open ${destination} for the seed's owner recovery.`} ~/.local/bin/rer signin cannot issue a link for this seed.`));
 }
 if (code === 'owner-signin-ambiguous') return refuse(`More than one D1 database of the ${environment} deployment holds an owner sign-in table, so rer cannot tell which one signs in the owner. Nothing was written.`);
 if (code === 'owner-not-claimed') return refuse(`No owner has claimed the ${environment} deployment yet. Run ~/.local/bin/rer deploy --environment ${environment}: it claims the owner. Nothing was written.`);
 const shown = /^[a-zA-Z0-9_-]{1,120}$/.test(code) ? redact(code) : 'signin-failed';
 const cause = providerFailure(error, redact) ?? localFailure(error, redact, shown);
 return new RerError('command_failed', `~/.local/bin/rer signin failed: ${shown}${cause ? ` (${cause})` : ''}. No sign-in link was issued; run ${again} again.`, 1);
}

// A failure with no Cloudflare answer (a lock, file or process read on this machine) says so,
// with the error's own code and first line, redacted and without URLs.
function localFailure(error, redact, shown) {
 const code = typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code) ? error.code : undefined;
 const call = typeof error?.syscall === 'string' && /^[a-z_]{1,32}$/.test(error.syscall) ? ` ${error.syscall}` : '';
 const said = providerText(String(error?.message ?? error).split('\n', 1)[0], redact, 300);
 if (!code && said === shown) return undefined;
 return `no Cloudflare response; ${code ? `${code}${call}: ` : ''}${said}`;
}
