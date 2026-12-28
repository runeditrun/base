import { rerInvocation, shared } from './shared.mjs';
import { declarationFor } from './deploy-command.mjs';
import { deployEnvironment, deployAgain, putBackAgain } from './deploy-inputs.mjs';
import { loginCommand } from './cloudflare-login.mjs';
import { deploymentRecord } from './deployment-record.mjs';
import { invalid, missing, refuse, RerError } from './errors.mjs';
import { settingKinds } from './deploy-settings.mjs';
import { main as owner } from '../modules/deploy-kit/owner-cli.mjs';
import { deployDiagnostic, providerFailure, providerText, ownerTargetFailure, unfinishedPutBack } from '../modules/deploy-kit/diagnostics.mjs';
import { workerReplacementRecovery } from '../modules/deploy-kit/owner-settings.mjs';
import { secretChangeMessage, workersScopeMessage } from './deploy-secret-error.mjs';
import { savedSecrets, savedSecretsFile } from './deploy-secrets.mjs';
import { OPERATOR_AS } from '../modules/deploy-kit/member-signin.mjs';
import { SMOKE_AS, SMOKE_EMAIL } from '../modules/deploy-kit/smoke-account.mjs';

// rer signin: the owner's way into a hosted install without mail. With the same
// Cloudflare credentials that deployed it, rer writes a one-time grant (only its
// SHA-256) into the deployment's auth D1 and prints the link once to this terminal.
// It never reaches a log, receipt or the deploy record; the Worker admits it only
// for the recorded owner, once, within 15 minutes, and logs its use.
export async function signinCommand(project, options, out, { fetch } = {}) {
 if (options.as !== undefined && options.mail) throw invalid(`--as and --mail do not combine: --mail asks the tool to mail its owner. Run ${rerInvocation()} signin --as ${OPERATOR_AS} for a member's link.`);
 if (options.as !== undefined && options.as !== OPERATOR_AS && !/^[^\s@<>'"\x00-\x1f]{1,128}@[^\s@<>'"\x00-\x1f]{1,120}\.[^\s@<>'"\x00-\x1f]{1,60}$/.test(options.as.trim())) throw invalid(`--as takes ${OPERATOR_AS} or the email of an active member of the deployment.`);
 if (options.as?.trim().toLowerCase() === SMOKE_EMAIL) throw invalid(`${SMOKE_EMAIL} is rer smoke's own account, opened only while ${rerInvocation()} smoke runs.`);
 if (options.mail) return (await import('./signin-mail.mjs')).signinMailCommand(project, options, out, { ...(fetch ? { fetch } : {}) });
 const result = await mintSignin(project, options, out, { fetch });
 const minutes = Math.round((result.expiresAt - Date.now()) / 60000);
 if (options.as !== undefined) {
  if (!options.json) out.human(`One-time sign-in link for ${result.email} (role ${result.role}), never the owner: it opens the app past the owner's first run and leaves /setup untouched.${result.created ? ' rer added this member account for agents; it shows in the team list.' : result.addedOnConfirm ? ' The app adds this member account for agents when the link is confirmed; it shows in the team list.' : ''} It works once and expires in ${minutes} minutes. rer does not save it; open it now:\nRER_OPEN ${result.link}`);
  return { member: result.email, role: result.role, expiresAt: result.expiresAt, ...(options.json ? { link: result.link } : {}) };
 }
 if (!options.json) out.human(`One-time sign-in link for the owner ${result.email}. It works once, only for that owner, and expires in ${minutes} minutes. rer does not save it; open it now:\nRER_OPEN ${result.link}`);
 return { owner: result.email, expiresAt: result.expiresAt, ...(options.json ? { link: result.link } : {}) };
}

// The link itself, minted with the Cloudflare credentials that deployed the environment:
// the owner's, or with options.as a member's. The caller decides whether it is printed.
// With close, it instead sets rer smoke's own account inactive again (member-signin.mjs).
// `state` names a deployment record kept elsewhere than where rer itself looks.
export async function mintSignin(project, options, out, { fetch, close = false, origin, state: recorded } = {}) {
 if (project.profile !== 'first-party' || typeof project.adapter?.deploy !== 'function') throw refuse(`${rerInvocation()} signin needs a seed with an owner-account deploy declaration.`);
 const root = project.root, environment = options.environment ?? 'production';
 const again = deployAgain(options, 'signin');
 const { path, value: declaration } = await declarationFor(root, project.adapter, options);
 const state = recorded ?? await deploymentRecord(root, { ...options, verb: 'signin' });
 const { env } = await deployEnvironment({ root, options, declaration, localOnlyKeys: project.adapter.localOnlyKeys ?? [] });
 if (['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'].some(name => !env[name]?.trim())) throw missing(`${rerInvocation()} signin uses the Cloudflare credentials that deployed this environment: run ${loginCommand()} to use your own login on this computer, or set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the environment or an --env-file, then run it again.`);
 const { createRedaction } = await shared('redaction.mjs');
 const redaction = createRedaction();
 redaction.addSecrets([...(await settingKinds({ declaration, setupManifest: project.setupManifest })).privateValues(env), env.CLOUDFLARE_ACCOUNT_ID]);
 const signinAs = close ? { close: true } : options.as === undefined ? undefined : { as: options.as.trim(), sessionSecret: await sessionSecret({ root, environment, declaration, adapter: project.adapter, env, again }), ...(origin ? { origin } : {}) };
 if (signinAs?.sessionSecret) redaction.addSecrets([signinAs.sessionSecret]);
 try { return await owner(['signin', '--declaration', path, '--environment', environment, ...(state ? ['--state', state] : [])], env, { cwd: root, localOnlyKeys: project.adapter.localOnlyKeys ?? [], ...(fetch ? { fetch } : {}), ...(signinAs ? { signinAs } : {}), ...(options.json ? {} : {notice:line => out.human(line)}) }); }
 catch (error) { throw Object.assign(failure(error, { environment, deploy: deployAgain(options), putBack: putBackAgain(options), again, adapter: project.adapter, redact: redaction.redact, smoke: close || signinAs?.as === SMOKE_AS }), error.smokeClosed === undefined ? {} : { smokeClosed: error.smokeClosed }); }
}

// The session secret the deployed Worker keys its email links with: the deploy's own
// precedence (environment or --env-file, then the value rer kept for this environment).
async function sessionSecret(input) {
 const { environment, again } = input;
 const { binding, item, value } = await deployedSessionSecret(input);
 if (!item) throw refuse(`This seed's deployment declares no ${binding}, so ${rerInvocation()} signin --as cannot issue a member's link for it.`);
 if (!value) throw missing(`${rerInvocation()} signin --as needs the ${binding} this checkout kept when it deployed ${environment} (${savedSecretsFile(environment)}). Run it from the checkout that deployed it, or set ${item.environment} in an --env-file, then run ${again} again.`);
 return value;
}

export async function deployedSessionSecret({ root, environment, declaration, adapter, env }) {
 const binding = adapter?.hooks?.sessionSecretKey ?? 'SESSION_SECRET';
 const item = (Array.isArray(declaration.secrets) ? declaration.secrets : []).find(entry => entry?.binding === binding);
 return { binding, item, value: item && (env[item.environment]?.trim() || (await savedSecrets(root, environment))[binding]) };
}

function failure(error, { environment, deploy, putBack, again, adapter, redact, smoke = false }) {
 if (ownerTargetFailure(error)) return refuse(redact(ownerTargetFailure(error)));
 const unfinished = unfinishedPutBack(error, putBack, again);
 if (unfinished) return new RerError('command_failed', `No sign-in link was issued.\n${redact(unfinished)}`, 1);
 const code = deployDiagnostic(error, redact)?.code ?? error.message;
 const unsettled = code === 'secret-change-unsettled' && secretChangeMessage(error, deploy, again);
 if (unsettled) return refuse(unsettled);
 if (code === 'missing-owner-receipt') return refuse(`This checkout has no completed rer deployment of the ${environment} environment. Run ${rerInvocation()} signin from the checkout that deployed it (${rerInvocation()} deploy --environment ${environment}).`);
 if (code === 'owned-resource-replaced') return refuse(`rer could not verify ownership of the ${environment} Worker (owned-resource-replaced). ${workerReplacementRecovery(deploy, error)}`);
 if (code === 'owner-signin-unsupported') {
  const path = adapter.signInPath;
  if (path !== undefined && (typeof path !== 'string' || path.length > 2048 || !path.startsWith('/') || path.startsWith('//') || /[\\\s\u0000-\u001f\u007f-\u009f]/u.test(path))) return invalid(`The adapter signInPath must be a same-origin browser path such as /login. Correct the seed declaration, then run ${rerInvocation()} signin again.`);
  const destination = new URL(path ?? '/setup', error.origin).href;
  return refuse(redact(`The ${environment} deployment signs owners in through the seed's own sign-in flow. ${path ? `Open ${destination} to sign in.` : `Open ${destination} for the seed's owner recovery.`} ${rerInvocation()} signin cannot issue a link for this seed.`));
 }
 if (code === 'owner-signin-ambiguous') return refuse(`More than one D1 database of the ${environment} deployment holds an owner sign-in table, so rer cannot tell which one signs in the owner. Nothing was written.`);
 if (code === 'smoke-account-changed') return refuse(`rer smoke's account (${SMOKE_EMAIL}) on the ${environment} deployment is not as rer smoke last left it: someone changed its role or status. rer leaves that choice alone; an owner can reactivate it as an admin in the team list for smoke to sign in again. Nothing was written.`);
 if (code === 'smoke-running') return refuse(`Another rer smoke opened its account on the ${environment} deployment about ${Math.max(0, Math.round((Date.now() - error.since) / 1000))} s ago and has not closed it; it may still be running, or it was stopped. Run it again when that one ends: after 30 minutes a run takes over an account left open. Nothing was written.`);
 if (code === 'smoke-account-unaudited') return refuse(`The ${environment} deployment keeps no auth audit log (oa_auth_audit), so rer smoke cannot record what it does with its account there. Nothing was written.`);
 if (code === 'member-signin-unsupported') return refuse(redact(smoke
  ? `The ${environment} deployment signs people in through the seed's own accounts, not Base operator-auth's email links, so ${rerInvocation()} signin --as cannot issue a member's link for this seed. Nothing was written.`
  : `The ${environment} deployment signs people in through the seed's own accounts and offers no member sign-in door (an oa_member_signins table and /auth/member-signin), so ${rerInvocation()} signin --as cannot issue a member's link for this release of the seed. Nothing was written.`));
 if (code === 'member-signin-ambiguous') return refuse(`More than one D1 database of the ${environment} deployment holds a sign-in link table, so rer cannot tell which one signs people in. Nothing was written.`);
 if (code === 'member-not-found') return refuse(redact(`No one with the email ${error.email} is a member of the ${environment} deployment. Use ${rerInvocation()} signin --as operator, or have an owner add them in the app first. Nothing was written.`));
 if (code === 'member-is-owner') return refuse(redact(`${error.email} is an owner of the ${environment} deployment; --as signs in members only. ${rerInvocation()} signin without --as gives the owner's link. Nothing was written.`));
 if (code === 'member-provider-required') return refuse(redact(`The ${environment} deployment sends ${error.email}'s domain through its identity provider, so an email link would not sign them in. Nothing was written.`));
 if (code === 'member-changed') return refuse(redact(`${error.email} changed on the ${environment} deployment while rer wrote the link (or the owner left); rer withdrew it. Run ${again} again.`));
 if (code === 'member-not-active') return refuse(redact(error.status === 'invited'
  ? `${error.email} has not accepted their invitation to the ${environment} deployment, so rer issues no link for them. Nothing was written.`
  : `${error.email} is ${error.status} on the ${environment} deployment, so rer issues no link for them; only an owner can reactivate them. Nothing was written.`));
 if (code === 'member-link-refused' && error.door) return refuse(redact(`The ${environment} deployment's own member sign-in door refused the grant rer wrote (${error.status}). rer withdrew it; nothing else changed.`));
 if (code === 'member-link-refused') {
  const kept = `${savedSecretsFile(environment)} no longer holds the session secret the live Worker uses`, page = `The ${environment} deployment's own confirmation page`;
  const rules = `the app's own sign-in rules, such as an allow list of addresses (AUTH_ALLOW_LIST), leave ${error.email} out`;
  return refuse(redact(`${error.reason === 'unanswered' ? `${page} did not answer for the member link rer wrote (${error.status}), so rer cannot say that the link works. Check that the app is up, then run ${again} again.`
   : error.reason === 'person' ? `${page} refused the member link rer wrote because ${rules}. The role (${error.role}) is not the reason, and the session secret is right. Let the address in there, or name a member the app lets in.`
   : error.reason === 'secret' ? `${page} refused the member link rer wrote (${error.status}) because ${kept}.`
   : `${page} refused the member link rer wrote (${error.status}): either ${kept}, or ${rules}.`} rer withdrew the link; nothing else changed.`));
 }
 if (code === 'owner-not-claimed') return refuse(`No owner has claimed the ${environment} deployment yet. Run ${rerInvocation()} deploy --environment ${environment}: it claims the owner. Nothing was written.`);
 if (code === 'workers-subdomain-missing') return refuse(redact(`${workersScopeMessage(error)} No sign-in link was issued.`));
 const shown = /^[a-zA-Z0-9_-]{1,120}$/.test(code) ? redact(code) : 'signin-failed';
 const cause = providerFailure(error, redact) ?? localFailure(error, redact, shown);
 return new RerError('command_failed', `${rerInvocation()} signin failed: ${shown}${cause ? ` (${cause})` : ''}. No sign-in link was issued; run ${again} again.`, 1);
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
