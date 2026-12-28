import { rerInvocation } from './shared.mjs';
import { refuse } from './errors.mjs';
import { main as owner } from '../modules/deploy-kit/owner-cli.mjs';
import { hookState } from './deploy-hook-record.mjs';
import { selectedSso, deployDependencyInputs, recipientIssue } from './deploy-signin-inputs.mjs';
import { productionMail, mailOffSignInCommand, providerChoices } from './production-mail.mjs';
import { mailSwitch, mailOnLater } from './deploy-mail-change.mjs';
import { localSettingKeys } from './settings.mjs';
import { workersScopeMessage } from './deploy-secret-error.mjs';
import { heldDeployments } from './deployment-record.mjs';
import { deployAgain, putBackAgain } from './deploy-inputs.mjs';
import { unfinishedPutBack } from '../modules/deploy-kit/diagnostics.mjs';
import { workerReplacementRecovery } from '../modules/deploy-kit/owner-settings.mjs';

// What a deploy says when outbound email is deliberately off: the state and the way in. A seed that
// declares its mail credential secrets (`mail.credentialSecretNames`) gets this line only when it is
// true: with the Worker's bound secret names in `live`, a bound mail secret is named instead, and
// without them (a dry run reads no secrets) the line says the bound secrets were not read.
export function mailOffNotice({ signIn, credentialNames = [], turnOn, explicitOff }, environment = 'production', live) {
 signIn = signIn.replace(/^rer(?=\s|$)/, () => rerInvocation());
 if (credentialNames.length && Array.isArray(live)) {
  const bound = credentialNames.filter(name => live.includes(name));
  if (bound.length) return `Outbound email is configured by the secrets bound on this environment's Worker: ${bound.join(', ')} (names only; values are never printed). This deploy's MAIL_PROVIDER=none setting does not remove them; turn mail off with ${rerInvocation()} deploy --environment ${environment} --unset-secret and these names. Sign in without mail with \`${signIn}\` for the ${environment} environment, from this checkout with the Cloudflare credentials that deployed it.`;
 }
 const unread = credentialNames.length && !Array.isArray(live) ? ` The bound secrets were not read: if one of ${credentialNames.join(', ')} is bound on the Worker, outbound email is configured by it.` : '';
 return `Outbound email is off (MAIL_PROVIDER=none): no mail credential is bound and this installation sends nothing. Sign in without mail with \`${signIn}\` for the ${environment} environment, from this checkout with the Cloudflare credentials that deployed it. ${mailOnLater(turnOn, environment, explicitOff)}${unread}`;
}

// Validate the shared email/identity contract using the bindings that will reach
// the runtime. Independently authored authentication remains the adapter's job.
// `mailOffSignIn` names the seed's mail-less sign-in command when the caller holds it apart
// from `adapter` (the owner deploy runs on the lifecycle, the seed declares on its command adapter).
export async function requireProductionAuth({ root, declaration, env, setupManifest, setupSeed, adapter, declarationPath, options = {}, mailOffSignIn: declaredSignIn = mailOffSignInCommand(adapter), report, ownerUpload, answerInput, automaticMail = false }) {
 const again = deployAgain(options);
 const dependencies = setupManifest?.dependencies?.filter(item => item.interface === 'oidc-provider@1') ?? [];
 const mail = await productionMail(root, declaration, env, declarationPath, adapter, declaredSignIn, report, ownerUpload, again);
 const claim = setupManifest?.steps?.find(step => step.type === 'owner-claim');
 if (!claim && !dependencies.length && !mail.declared) return;
 // MAIL_PROVIDER=none is accepted only for a seed that declares how its owner signs in without mail.
 const mailOffSignIn = mail.off ? declaredSignIn : undefined;
 // The secret names this environment's Worker holds, read once; a first deploy holds none.
 let held;
 const inspect = async () => held ??= await (async () => {
  try {
   const state = await hookState(root, options.environment ?? 'production');
   return await owner(['inspect', '--declaration', declarationPath, '--environment', options.environment ?? 'production', ...(state ? ['--state', state] : [])], env, { cwd: root, localOnlyKeys: adapter?.localOnlyKeys, adoptSettings: true, deployPreflight: ownerUpload === true && Boolean(mail.allowedDestinations || dependencies.length), inspectMailbox: Boolean(mail.allowedDestinations), ownerEmailField:localSettingKeys({setupManifest,adapter}).email });
  } catch (error) {
   if (error.firstClaim === 'unverified') throw error;
   const unfinished = unfinishedPutBack(error, putBackAgain(options), again);
   if (unfinished) throw refuse(`${unfinished} Nothing was built or uploaded.`);
   if (error.message === 'owned-resource-replaced') {
    const reason = `rer could not verify ownership of the ${options.environment ?? 'production'} Worker (owned-resource-replaced). ${workerReplacementRecovery(again, error)}`;
    throw Object.assign(refuse(`${reason} Nothing was built or uploaded.`), {pendingReason:reason});
   }
   if (error.message === 'workers-subdomain-missing') { const reason = workersScopeMessage(error); throw Object.assign(refuse(`${reason} Nothing was built or uploaded.`), {pendingReason:reason}); }
   if (!['missing-owner-receipt', 'missing-input'].includes(error.message) || (await heldDeployments(root)).some(item => item.environment === (options.environment ?? 'production'))) {
    const reason = `Production sign-in could not verify the existing deployment and its mail secrets${/^[a-z][a-z0-9-]{0,80}$/.test(error.message)?` (${error.message})`:''}.`;
    throw Object.assign(refuse(`${reason} Restore provider access and the owned deployment record before retrying.`), {pendingReason:reason});
   }
   return { liveSecrets: [] };
  }
 })();
 const project = { root, setupManifest, setupSeed, adapter };
 const input = await deployDependencyInputs(project, answerInput, declaration, env);
 const canReadLive = options.platform !== 'container' && !options.dryRun && declarationPath;
 const ssoIssuer = canReadLive && dependencies.length && await selectedSso({
  project, input, dependencies, inspect, address: () => owner(['address', '--declaration', declarationPath, '--environment', options.environment ?? 'production'], env, {cwd:root}),
 });
 if (mailOffSignIn) {
  if (mail.offConflicts.length) throw refuse(`MAIL_PROVIDER=none turns outbound email off, and ${mail.offConflicts.join(', ')} would bind a way to send. Remove ${mail.offConflicts.length > 1 ? 'them' : 'it'} or choose a mail provider. Nothing was built or uploaded.`);
  return { mailOff: { signIn: mailOffSignIn, credentialNames: mail.credentialNames, turnOn: mailSwitch(declaration), explicitOff: !automaticMail } };
 }
 const liveSecrets = async () => (await inspect()).liveSecrets;
 if (mail.senderIssue && options.verb === 'deploy' && !(options.dryRun && mail.fixtureSender)) throw refuse(`${mail.senderIssue} Nothing was built or uploaded.`);
 // A blank MAIL_PROVIDER is the value this deploy would bind, and the Worker would have no sender, so mail
 // cannot sign anyone in: unless the Worker already holds the setting, which the deploy keeps.
 const blank = mail.blankProvider() && !(mail.providerHeldPossible && canReadLive && !mail.blankProvider(await liveSecrets()));
 const configured = !blank && (mail.configured() || mail.canInspect && canReadLive && mail.configured(await liveSecrets()));
 if (configured && !mail.allowedDestinations) return;
 if (ssoIssuer) return { ssoIssuer };
 const recipient = mail.allowedDestinations && await recipientIssue({
  project, declaration, env, environment: options.environment ?? 'production', destinations: mail.allowedDestinations, inspect: canReadLive ? inspect : undefined,
 });
 if (configured && !recipient) return;
 // A dry run goes ahead without the mail inputs and lists them as needed for a real deploy.
 const choices = providerChoices(declaredSignIn);
 const missingMail = [recipient, mail.missing].filter(Boolean).join(', ');
 if (options.dryRun) return { signIn: `${blank ? `MAIL_PROVIDER (it resolves blank; set it to ${choices})` : missingMail}${dependencies.length ? ', or an approved Auth SSO install' : ''}` };
 if (blank) throw refuse(`MAIL_PROVIDER resolves to a blank value, which this deploy would bind as the Worker's mail provider, leaving sign-in mail with no sender. Accepted values: ${choices}. Set ${mail.providerEnvironment ? `${mail.providerEnvironment} in your environment or --env-file, or ` : ''}vars.MAIL_PROVIDER in ${declarationPath ?? 'the deploy declaration'}. Nothing was built or uploaded.`);
 throw refuse(`Production sign-in is not configured. Configure outbound email; missing or invalid: ${missingMail}. Mail settings (mail.sender's answer, as given, or your own provider's) go in an owned 0600 --env-file, not in ${declarationPath ?? 'the deploy declaration'}; once they are set, run ${again}. Or select and approve an Auth SSO install through the declared oidc-provider@1 setup dependency. Local dev and demo use automatic RER_OPEN sign-in. Nothing was built or uploaded.`);
}
