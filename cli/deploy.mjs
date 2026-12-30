import { confirmMail, finishChecks, finishPublicWorker, finishUnanswered, finishUpload, foreignVersion, keepRecord, ownHook, unansweredCheck, unidentifiedFirstUpload } from './deploy-outcome.mjs';
import { localSettingKeys } from './settings.mjs';
import { rerInvocation, shared } from './shared.mjs';
import { requireProductionAuth, mailOffNotice } from './production-auth.mjs';
import { mailOffSignInCommand, productionMail, realSender, senderProblem } from './production-mail.mjs';
import { deployMailSender } from './deploy-mail-sender.mjs';
import { deployBusiness } from './deploy-business.mjs';
import { checkMailSecretChange, leavesRelay, relayBindings, heldMailChange, relayKeyChange } from './deploy-mail-change.mjs';
import { readDeployDeclaration } from './deploy-declaration.mjs';
import { deployDiagnostic, migrationFailure, providerFailure, assetFailure, ownerTargetFailure, unfinishedPutBack } from '../modules/deploy-kit/diagnostics.mjs';
import { settingKinds, switchableDeclarationHelp } from './deploy-settings.mjs';
import { missing, invalid, refuse, RerError } from './errors.mjs';
import { domainMailEnvironment } from '../modules/deploy-kit/domain-mail-input.mjs';
import { recordedDomainMail } from '../modules/deploy-kit/recorded-domain-mail.mjs';
import { withMailInputs } from '../modules/deploy-kit/mail-inputs.mjs';
import { workerReplacementRecovery } from '../modules/deploy-kit/owner-settings.mjs';
import { accountNeed } from './account-needs.mjs';
import { definiteProviderRefusal } from '../modules/deploy-kit/provider.mjs';
import { workerLimitsMessage } from '../modules/deploy-kit/worker-limits.mjs';
import { secretFailureMessage, secretChangeMessage, workersScopeMessage } from './deploy-secret-error.mjs';
import { refuseLocalModels } from '../modules/deploy-kit/local-only.mjs';
import { deployEnvironment, deployAgain, putBackAgain } from './deploy-inputs.mjs';
import { claimHostedOwner } from './deploy-owner.mjs';
import { deployOwnerInput } from './deploy-owner-input.mjs';
import { absentOwnerAnswers, ownerAnswersMissing } from './deploy-owner-answers.mjs';
import { checkHostedSetup, hostedSetupFailure } from './deploy-setup.mjs';
import { checkHostedEntry, deployEntryPaths } from './deploy-entry.mjs';
import { mutationReadinessFailure } from './deploy-readiness.mjs';
import { committedSource } from './deploy-source.mjs';
import { deployBrandFiles, brandingFile } from './deploy-brand.mjs';
import { hookState, forgetHookState } from './deploy-hook-record.mjs';
import { forgetMailBusiness } from './deploy-mail-record.mjs';
import { deploymentRecord } from './deployment-record.mjs';
import { cloudflareCredentials, missingCredentialsMessage } from './deploy-needs.mjs';
import { keptSecrets, keepSecrets, setAsideSecrets, savePairing, savedSecretsFile } from './deploy-secrets.mjs';
import { withoutLocalSettings, refuseLocalEnvOutput } from './local-env.mjs';
import { deployProductDirectory, deployProductArguments } from './deploy-product.mjs';
import { rotateInstallationKey, reopenInstallationKey, keepInstallationKey } from './deploy-installation-key.mjs';
import { deployPlanLines, rerSuppliedSecrets, withSecretSources } from './deploy-plan.mjs';
import { removalPlanLines, saveBeforeRemoval } from './deploy-remove.mjs';
import { deployCrons } from './scheduled.mjs';
import { hasPairingTrust, importDoor, ownerPairingInputs, pairedBindings, pairingTrust } from '../modules/deploy-kit/pairing-inputs.mjs';
import { pairingProof } from '../modules/deploy-kit/pairing-proof.mjs';
import { publicOrigin } from '../modules/deploy-kit/public-origin.mjs';
import { endBusinessPolicy } from './deploy-pairing.mjs';
import { businessAccessOutcome, businessAccessRefusal } from './business-access-report.mjs';
import { pairCommand, pairingHalfFinished, pairingOutcome, pairingRefusal, unpairingOutcome, unpairingRefusal } from './pairing-report.mjs';
import { deployTurnstile } from './deploy-turnstile.mjs';
import { turnstileNeed } from '../modules/deploy-kit/turnstile-need.mjs';
import { relative } from 'node:path';
import { collisionNote } from './deploy-collision.mjs';

export { DOMAIN_MAIL_INPUT } from '../modules/deploy-kit/domain-mail-input.mjs';

export function ownerDeploy(defaultPath, lifecycle, { acquireBusinessSender = true } = {}) {
 // rer verify serves the build with this declaration's vars and secrets.
 return Object.assign(async function deploy({ root, options, store, signal, operationToken, localOnlyKeys = [], checkBuild = async () => {}, setupManifest, setupSeed, linkDependencies, adapter = lifecycle, declarationPath: selectedPath, brand, answerInput }) {
  // A directly registered controller uses the declaration validated by the lifecycle.
  // A wrapper can prepare its own declaration between preflight and calling ownerDeploy.
  const hookPath = adapter.deploy === deploy ? undefined : defaultPath;
  const declarationPath = hookPath ?? selectedPath ?? adapter.deployDeclaration ?? defaultPath;
  try { await refuseLocalModels(root); } catch { throw refuse('Deploy refuses the local-only key file .rer/local/models.json. Remove live-dev credentials before deployment.'); }
  let declaration = (await readDeployDeclaration(root, declarationPath, {environment:options.environment, localOnlyKeys})).value;
  // The plan binds Base's mail inputs the owner gives, listed in deploy.json or not: every check below reads the same list.
  let sourceDeclaration = declaration;
  declaration = withMailInputs(sourceDeclaration);
  const environment = options.environment ?? 'production';
  const settings = lifecycle.hooks?.secrets ?? lifecycle.settings;
  const readInputs = data => deployEnvironment({root, options, ...data});
  const again = deployAgain(options);
  const change = [options.remove && '--remove', options.setSecret && '--set-secret', options.unsetSecret && '--unset-secret', options.rotateSecret && '--rotate-secret', options.reopenInstallationKey && '--reopen-installation-key', options.pair && '--pair', options.unpair && '--unpair', options.business && '--business'].filter(Boolean);
  // The command that finishes what this run started: the same verb, never a plain deploy in its place.
  const retry = options.remove ? `${again} --remove${options.yes ? ' --yes' : ''}` : options.pair ? pairCommand(again, options.endBusiness?.split(',')) : options.setSecret ? `${again} --set-secret ${options.setSecret}` : options.unsetSecret ? `${again} --unset-secret ${options.unsetSecret}` : options.rotateSecret ? `${again} --rotate-secret ${options.rotateSecret}` : options.reopenInstallationKey ? `${again} --reopen-installation-key ${options.reopenInstallationKey}` : options.business ? `${again} --business ${options.business}` : again;
  if (change.length > 1 || change.length && options.dryRun && !options.remove) throw invalid(`Use ${change.join(', ')}${options.dryRun ? ' and --dry-run' : ''} on separate runs.`);
  const productDirectory = change.length ? undefined : deployProductDirectory(declaration);
  const recordedState = change.length ? await deploymentRecord(root, options) : undefined;
  // A dry run reads the settings file too, so a refused key fails here and not only on the real deploy.
  if (options.dryRun && options.envFile) await readInputs({ declaration, localOnlyKeys });
  let pending, production, ownerInput, signIn, mailOff, ssoIssuer, sender, businessConnection, relayMail = {};
  if (!change.length) {
   const replacements = {
    ...answerInput?.files,
    ...await deployBrandFiles(root, brand, answerInput?.files[brandingFile]),
   };
   businessConnection = deployBusiness(signal);
   production = await readInputs({ declaration, setupManifest, adapter, settings, localOnlyKeys, answerInput });
   production.env = domainMailEnvironment(sourceDeclaration, production.env);
   const recorded = await recordedDomainMail(root, environment, await hookState(root, environment), sourceDeclaration, production.env, {
    offline:options.dryRun, signal, onPendingUpload: value => { if (!options.dryRun) pending = value; }
   }).catch(error => {
    if (!pending) throw error;
    throw refuse(pendingFailure(pending, error, again));
   });
   if (pending) {
    const absent = cloudflareCredentials.filter(name => !production.env[name]?.trim());
    if (absent.length) throw missing(`Missing Cloudflare credentials: ${absent.join(' and ')}. The recorded ${pending.publicWorker ? 'public Worker' : 'Worker'} upload is pending verification. Set them first.\n${finishPending(pending, again)}`);
   }
   sourceDeclaration = recorded.declaration;
   Object.assign(production.env, recorded.retainedOff);
   declaration = withMailInputs(sourceDeclaration, production.env);
   const mailOffSignIn = mailOffSignInCommand(adapter) ?? mailOffSignInCommand(lifecycle);
   // Day-one mail from the Business this computer is connected to (deploy-mail-sender.mjs). With no sender, a seed that
   // signs its owner in without mail deploys with MAIL_PROVIDER=none; any other is refused below, as before.
   const ownerField = declaration.secrets?.find?.(item => item?.binding === setupManifest?.steps?.find(step => step.type === 'owner-claim')?.emailField);
   if (acquireBusinessSender) sender = await deployMailSender({ root, declaration, declarationPath, env: production.env, options, localOnlyKeys, businessConnection, firstDeployOnly: acquireBusinessSender === 'first',
    name: adapter?.product ?? lifecycle.product ?? declaration.project.split('/').at(-1), brandName: brand?.name ?? answerInput?.brandName, ownerEmail: ownerField ? production.env[ownerField.environment] ?? '' : undefined,
    credentialNames: async () => (await productionMail(root, declaration, production.env, declarationPath, lifecycle, undefined, undefined, true)).credentialNames,
    report: line => store.report(line), addSecret: value => store.addSecrets?.([value]) });
   if (sender?.off) {
    store.report(`${mailOffSignIn ? 'Mail is off' : 'No mail sender from Run Edit Run'}: ${sender.off.replace(/[.\s]+$/, '')}.`);
    if (mailOffSignIn) relayMail = { [declaration.secrets.find(item => item?.binding === 'MAIL_PROVIDER').environment]: 'none' };
   }
   Object.assign(relayMail, sender?.values);
   Object.assign(production.env, relayMail);
   declaration = withMailInputs(sourceDeclaration, production.env);
   const notices = [];
   ({signIn, mailOff, ssoIssuer} = await requireProductionAuth({ root, declaration, env: production.env, setupManifest, setupSeed, adapter, answerInput, declarationPath, options, mailOffSignIn, report: line => notices.push(line), ownerUpload: true, automaticMail: Boolean(sender) }) ?? {});
   // Mail settings the person gave, beside mail the Worker already holds: refused before the build when they would mix.
   let heldMail = [], live;
   const liveSecrets = async () => {
    const state = await hookState(root, environment);
    try { return live ??= (await (await import('../modules/deploy-kit/owner-cli.mjs')).main(['address', '--declaration', declarationPath, '--environment', environment, ...(state ? ['--state', state] : [])], production.env, { cwd: root, localOnlyKeys, signal, checkMail: true })).liveSecrets; }
    catch (error) {
     signal?.throwIfAborted();
     if (pending) throw refuse(pendingFailure(pending, error, again));
     if (error instanceof RerError) throw error;
     const scope = workersScopeMessage(error);
     if (scope) throw refuse(scope);
     throw refuse(`rer could not read which settings this environment's Worker holds${/^[a-z][a-z0-9-]{0,80}$/.test(error.message) ? ` (${error.message})` : ''}. Restore Cloudflare access and deploy again. Nothing was built or uploaded.`);
    }
   };
   const reachable = !options.dryRun && cloudflareCredentials.every(name => production.env[name]?.trim());
   if (reachable && !Object.keys(relayMail).length) {
    heldMail = await liveSecrets();
    const kept = heldMailChange(declaration, production.env, heldMail, again);
    if (kept && !pending) store.report(kept);
   }
   // The MAIL_FROM notice is true only when this deploy sends MAIL_FROM: a held one is kept.
   if (!heldMail.includes('MAIL_FROM')) for (const line of notices) store.report(line);
   // Report required company settings still absent from both sources before building.
   const asked = reachable ? absentOwnerAnswers(declaration, setupManifest, production.env) : [];
   const held = asked.length ? await liveSecrets() : [];
   const unheld = asked.filter(item => !held.includes(item.binding));
   if (unheld.length) throw ownerAnswersMissing(unheld, { product: adapter?.product ?? lifecycle.product ?? declaration.project.split('/').at(-1), again, envFile: options.envFile });
   if (!options.dryRun) committedSource(root, options, pending);
   ownerInput = await deployOwnerInput({ root, adapter, setupSeed, options, signal, declaration, store, businessConnection, answerInput, env: production.env });
   await withoutLocalSettings(root, { settings: [...(Array.isArray(lifecycle.settings) ? lifecycle.settings : []), answerInput?.inside], operationToken, replacements }, () => lifecycle.run(root, {}, store, () => {}, signal, { verb: 'build', operationToken }));
   await checkBuild();
   await refuseLocalEnvOutput(root);
  }
  const { env: inputs, supplied, generated, reused, rotated } = await readInputs({ declaration, setupManifest, adapter, settings, localOnlyKeys, answerInput });
  const env = Object.assign(domainMailEnvironment(sourceDeclaration, inputs), relayMail);
  declaration = withMailInputs(sourceDeclaration, env);
  if (options.setSecret || options.unsetSecret) secretChangeInputs(declaration, options, env, again);
  if (options.pair) pairingChangeInputs(declaration, env, again);
  const kept = keptSecrets(declaration, setupManifest);
  if (!options.dryRun && cloudflareCredentials.some(name => !env[name]?.trim())) throw missing(missingCredentialsMessage(declaration, env, {dryRun:options.dryRun,signIn}));
  const { main } = await import('../modules/deploy-kit/owner-cli.mjs');
  // A change command (--remove, a secret change) plans nothing, so it reads no Worker configuration.
  const crons = change.length ? undefined : await deployCrons(root, adapter, declaration, productDirectory).catch(error => { throw refuse(`The declared scheduled triggers cannot be deployed: ${error.message} Nothing was uploaded.`); });
  if (crons?.length) store.report(`Scheduled triggers from the Worker configuration (${declarationPath} names none): ${crons.join(', ')}`);
  const { createRedaction } = await shared('redaction.mjs');
  const redaction = createRedaction();
  redaction.addSecrets((await settingKinds({ declaration, setupManifest })).privateValues(env));
  const claim = setupManifest?.steps?.find(item => item.type === 'owner-claim');
  const declared = binding => (Array.isArray(declaration.secrets) ? declaration.secrets : []).find(item => item?.binding === binding);
  const owner = async (command, extra = [], values = env, more = {}) => main([command, '--declaration', declarationPath, '--environment', environment, ...(['dry-run', 'local-plan', 'deploy', 'health'].includes(command) ? await deployProductArguments(root, productDirectory) : []), ...extra], values, { cwd: root, localOnlyKeys, signal, crons, ...more });
  // Keep confirmed creation events across deploy and the independent health call.
  const created = [];
  let step = 'deploy', deployed;
  try {
   if (options.remove && options.dryRun) {
    step = 'plan removal';
    const { plan } = await owner('remove', ['--dry-run', ...(recordedState ? ['--state', recordedState] : [])]);
    for (const line of removalPlanLines(plan)) store.report(line);
    return { dryRun: true, deployed: false, removed: [], providerChecked: plan.providerChecked, plan };
   }
   if (options.dryRun) {
    const state = await hookState(root, environment);
    const plan = withSecretSources((await owner('local-plan', state ? ['--state', state] : [])).plan, rerSuppliedSecrets({ declaration, setupManifest, supplied, environment }));
    store.report(`Deploy plan: ${JSON.stringify(plan)}`, { logOnly: true });
    for (const line of deployPlanLines(plan, declaration)) store.report(line);
    if (plan.pairingSettings?.length) store.report(`  Business pairing settings (set): ${plan.pairingSettings.join(', ')}`, { names: plan.pairingSettings });
    store.report(`Full plan: repeat this command with --json.${store.logPath ? ` Redacted capture log: ${relative(root, store.logPath)}` : ''}`);
    const needed = ownerInput.neededForRealDeploy;
    return { dryRun: true, deployed: false, providerChecked: false, plan, ...(needed?.length ? { neededForRealDeploy:needed } : {}) };
   }
   // A custom hook's own state file, when its deploy named one.
   const state = change.length ? recordedState : await hookState(root, environment);
   if (options.remove) {
    step = 'plan removal';
    let copies = [];
    const result = await owner('remove', state ? ['--state', state] : [], env, { async beforeRemove({ plan, api }) {
     copies = await saveBeforeRemoval({ root, plan, api, env, declaration, adapter, store, signal, again, yes: options.yes });
     step = 'remove';
    } });
    await forgetHookState(root, environment);
    await forgetMailBusiness(root, environment);
    const keptSecretsFile = await setAsideSecrets(root, environment);
    store.report(`Removed ${result.removed.join(', ') || 'nothing (already gone)'}; read back: none of them remains.`);
    if (keptSecretsFile) store.report(`What rer kept for ${environment}, its generated secrets and any Business pairing, is now in ${keptSecretsFile} (private; Git ignores it). A saved copy of its data needs those secrets to open its stored connections: to bring one back, copy that file to ${savedSecretsFile(environment)} before you deploy ${environment} again. Delete it when no saved copy is left.`);
    return { removed: result.removed, copies, deployed: false, ...(keptSecretsFile ? { keptSecretsFile } : {}) };
   }
   if (options.reopenInstallationKey) {
    step = 'secrets';
    await reopenInstallationKey({ root, environment, declaration, env, owner, state, kid: options.reopenInstallationKey, report: line => store.report(line), addSecrets: values => { redaction.addSecrets(values); store.addSecrets?.(values); } });
    return { reopened: options.reopenInstallationKey, deployed: false };
   }
   if (options.rotateSecret) {
    // The kit never replaces a secret its Worker holds: rotation is this explicit change, kept once it is live.
    step = 'secrets';
    for (const binding of rotated) {
     if (binding === 'INSTALLATION_KEY') {
      await rotateInstallationKey({ root, environment, declaration, env, owner, state, report: line => store.report(line), addSecrets: values => { redaction.addSecrets(values); store.addSecrets?.(values); } });
      continue;
     }
     await owner('secret', ['--set', binding, ...(state ? ['--state', state] : [])]);
     await keepSecrets({ root, environment, kept, env, generated: [binding], reused: [], report: () => {} });
     store.report(`Rotated ${binding} on this environment's Worker to a fresh value kept in .rer/deploy/${environment}.secrets.env, recorded its new version and verified hosted readiness.`, { names: [binding] });
    }
    return { rotated, deployed: false };
   }
   if (options.pair) {
    step = 'pairing';
    const agreed = options.endBusiness?.split(',') ?? [];
    const result = await owner('pair', [...agreed.flatMap(id => ['--end', id]), ...(state ? ['--state', state] : [])]).catch(error => {
     if (signal?.aborted) throw error;
     const reason = [/^[a-z][a-z0-9-]{0,80}$/.test(error.message) ? error.message : 'the provider request failed', providerFailure(error, redaction.redact)].filter(Boolean).join('; ');
     throw businessAccessRefusal(error, { again: retry, deploy: again }) ?? pairingRefusal(error, { again, agreed, reason }) ?? error;
    });
    const { bindings } = result, door = bindings.includes(importDoor) ? ` with ${importDoor}=${pairingDoor(declaration, env, again)}` : '';
    await savePairing(root, environment, pairingTrust(env));
    if (result.unchanged) store.report(`This environment's Worker already holds this Business pairing${door}: no new version was made, and hosted readiness was verified.`, { names: bindings });
    else store.report(`Applied the Business pairing (${bindings.filter(name => name === pairingProof || pairedBindings.includes(name)).join(', ')})${door} to this environment's Worker as one new version of the code it already runs: nothing was built or migrated, every other setting was kept, and hosted readiness was verified. A later deploy keeps the pairing by itself; rer also keeps ${env[pairingProof] ? `these lines but ${pairingProof}` : 'these lines'} in ${savedSecretsFile(environment)} (private; Git ignores it).${env[pairingProof] ? ` ${pairingProof} is a secret only the Worker holds.` : ''} To take the tool off its business, deploy with --unpair and without these lines in the --env-file.`, { names: bindings });
    for (const line of pairingOutcome(result, { again })) store.report(line);
    return { paired: true, complete: result.answered, bindings, ...(result.ended.length ? { ended: result.ended.map(({ installationId }) => installationId) } : {}), deployed: false };
   }
   if (options.business) {
    step = 'pairing';
    const entry = { again: retry, deploy: again, signin: deployAgain(options, 'signin'), environment, access: options.business };
    const result = await owner('business', ['--access', options.business, ...(state ? ['--state', state] : [])], env, { notice: line => store.report(line) })
     .catch(error => { throw businessAccessRefusal(error, entry) ?? error; });
    // This checkout keeps the pairing of a tool the Business may enter, and none of one where it may not.
    if (options.business !== 'enter') await savePairing(root, environment, {});
    else if (result.link) await savePairing(root, environment, result.link);
    for (const line of businessAccessOutcome(result, entry)) store.report(line);
    return { business: options.business, changed: !result.unchanged, deployed: false };
   }
   if (options.unpair) {
    step = 'pairing';
    const entry = { deploy: deployAgain({ ...options, unpair: false }), signin: deployAgain(options, 'signin') };
    const result = await owner('unpair', state ? ['--state', state] : [], env, { notice: line => store.report(line) }).catch(error => { throw unpairingRefusal(error, entry) ?? error; });
    // What this checkout kept of the pairing goes with it.
    await savePairing(root, environment, {});
    store.report(unpairingOutcome(result, entry), { names: result.bindings });
    const ended = await endBusinessPolicy(() => owner('end-policy', state ? ['--state', state] : []), { again, deploy: entry.deploy, report: line => store.report(line), redact: redaction.redact, signal });
    return { unpaired: true, changed: !result.unchanged || ended, deployed: false };
   }
   if (change.length) {
    step = 'secrets';
    const bindings = (options.setSecret ?? options.unsetSecret).split(','), flag = options.setSecret ? '--set' : '--unset';
    if (options.setSecret) relayKeyChange(declaration, bindings, (await owner('address', state ? ['--state', state] : [])).liveSecrets, again);
    await owner('secret', [...bindings.flatMap(binding => [flag, binding]), ...(state ? ['--state', state] : [])]);
    // Off the relay: a held relay URL goes too, so a later connected deploy keeps this mail. Only when held: removing a
    // name the Worker does not hold still retires it from later deploys.
    let relayRemoved = false;
    if (options.setSecret && leavesRelay(declaration, bindings, env)) {
     try {
      // The text relay goes with the mail relay: its key is the relay's, never the provider's.
      const live = (await owner('address', state ? ['--state', state] : [])).liveSecrets, relayNames = ['MAIL_RELAY_URL', 'TEXT_RELAY_URL'].filter(name => live.includes(name) && !bindings.includes(name));
      if (relayNames.includes('MAIL_RELAY_URL')) {
       await owner('secret', [...relayNames.flatMap(name => ['--unset', name]), ...(state ? ['--state', state] : [])]);
       relayRemoved = relayNames;
      }
     }
     catch (error) { throw new RerError('safety_refusal', `${bindings.join(', ')} ${bindings.length > 1 ? 'are' : 'is'} set and live, but checking for or removing Run Edit Run's MAIL_RELAY_URL did not finish (${error instanceof RerError ? error.message : 'the Worker secret change failed'}). Finish it with ${again} --unset-secret MAIL_RELAY_URL before any other deploy.`, 4); }
    }
    store.report(`${options.setSecret ? 'Set' : 'Removed'} ${bindings.join(', ')} on this environment's Worker as one new version that keeps every other setting of the live version, recorded it and verified hosted readiness. Nothing else to run: ${again} and ${deployAgain(options, 'signin')} recognise this version.`, { names: bindings });
    if (relayRemoved) {
     await forgetMailBusiness(root, environment);
     store.report(`Removed ${relayRemoved.join(' and ')} in a second version: this Worker no longer uses Run Edit Run's relay, and a later deploy keeps the mail set here. Revoke the relay's sender with ${rerInvocation()} business call mail.sender.revoke --tool NAME if one is live.`);
    }
    return { bindings, present: Boolean(options.setSecret), deployed: false };
   }
   store.report(`Deploying the ${environment} environment to your Cloudflare account. A deploy with many migrations or a long build can run longer than a tool's time limit: run it in the background and read its log${store.logPath ? ` (${relative(root, store.logPath)})` : ''}. If it is interrupted, keep the deployment record and repeat this command from the same commit: rer reads the live Worker first, then finishes the deploy or says why it cannot.`);
   await keepInstallationKey({ root, environment, declaration, env, generated });
   deployed = await owner('deploy', [], env, { ownerEmailField: localSettingKeys({setupManifest, adapter}).email, ownerTokenField:lifecycle.hooks?.owner?.tokenKey ?? claim?.tokenField, ssoIssuer, automaticMail: Boolean(sender), notice: line => store.report(line), onCreated: resource => created.push(redaction.redact(resource)) });
   step = 'save generated secrets';
   // A generated value the kit did not send stays unknown: the Worker kept its own.
   const sent = supplied.filter(name => deployed.sentSecrets.includes(name)), keptSent = [...generated, ...reused].filter(name => sent.includes(name));
   await keepSecrets({ root, environment, kept, env, generated: generated.filter(name => sent.includes(name)), reused: reused.filter(name => sent.includes(name)), report: (line, more) => store.report(line, more) });
   await savePairing(root, environment, deployed.pairing);
   if (deployed.newlyPaired) store.report(`Paired this environment's Worker with the business in the pairing lines this deploy was given. If the tool was taken off its business on purpose, take those lines out of the environment or --env-file and run ${rerInvocation()} deploy --environment ${environment} --unpair.`);
   else if (deployed.onlyAsks) store.report(`The Business may still ask here and not enter: this deploy kept that, whatever pairing lines it was given. ${rerInvocation()} deploy --environment ${environment} --business enter turns it off.`);
   else if (hasPairingTrust(deployed.pairing) && !hasPairingTrust(env)) store.report('Kept the Business pairing this Worker already holds.');
   else if (!hasPairingTrust(deployed.pairing) && hasPairingTrust(env)) store.report(`This environment's Worker holds no Business pairing, so the older one kept in ${savedSecretsFile(environment)} was not applied and is removed from there: the tool is off its business. To pair it, run ${again} --pair with the trust_env_file app.pair gives as its --env-file.`);
   const pairedFor = deployed.pairing.RER_OWNER_CLAIM_APP_ORIGIN, address = declaration.originVar && (publicOrigin(declaration, env) ?? deployed.origin);
   if (pairedFor && address && pairedFor !== address) store.report(`This tool now answers as ${address}, but its Business pairing still names another address: its business and its agents do not reach it here yet. Give the Business the new address, call app.pair, then run ${again} --pair with the trust_env_file it gives as an --env-file.${address === deployed.origin && declaration.publicOriginSetting ? ` If it should stay on its own domain, set ${declaration.publicOriginSetting} to that address and run ${again} instead.` : ''}`);
   if (deployed.unfinishedPairing?.length) store.report(pairingHalfFinished(deployed.unfinishedPairing, `${rerInvocation()} deploy --environment ${environment}`));
   const other = sent.filter(name => !keptSent.includes(name));
   if (other.length) store.report(`rer supplied ${other.join(', ')} from the local setup owner and fresh generated values.`, { names: other });
   step = 'health';
   await owner('health', [], env, {propagation:deployed.propagation, automaticMail: Boolean(sender)});
   step = 'inspect Worker';
   const { liveSecrets, retiredSecrets, ownerClaim } = await owner('inspect', [], env, {propagation:deployed.propagation});
   step = 'claim owner';
   const linked = token => linkDependencies?.(deployed.origin, token, () => owner('signin'), declaration, env);
   const claimed = await claimHostedOwner({ hook: lifecycle.hooks?.owner, setupManifest, declaration, deployed: { ...deployed, propagation:deployed.propagation, liveSecrets, retiredSecrets, ownerClaim }, env, ...ownerInput, supplied, addSecret: value => { redaction.addSecrets([value]); store.addSecrets?.([value]); },
    secret: (extra, values, options) => owner('secret', extra, values, options), beforeClaim: linked, recordClaim: outcome => owner('record-owner', ['--outcome', outcome]), inspect: () => owner('inspect', [], env, {propagation:{window:deployed.propagation.window, uploaded:deployed.propagation.uploaded}}), store, signal });
   // A seed that claims its owner its own way links with the token it was given.
   if (claimed === undefined) await linked(env[declared(claim?.tokenField ?? 'SETUP_TOKEN')?.environment]);
   step = 'verify hosted setup';
   await checkHostedSetup({ origin: deployed.origin, claimed: claimed ?? ownerClaim?.outcome, signal });
   // A fresh sender's settings the upload did not send (held ones it kept, or one an earlier --unset-secret retired) are set now.
   if (sender?.values) {
    // Settings the Worker neither held nor got from the upload (retired by an earlier --unset-secret) exist only once this step sets them.
    sender.unbound = relayBindings(declaration).filter(binding => !deployed.sentSecrets.includes(binding) && !sender.replace.includes(binding));
    sender.replace = [...sender.replace, ...sender.unbound];
   }
   if (sender?.replace?.length) {
    // The upload kept what the Worker held (the kit never replaces a held secret): switch those to the sender's now.
    step = 'secrets';
    try { await owner('secret', [...sender.replace.flatMap(binding => ['--set', binding]), ...(state ? ['--state', state] : [])], env, { automaticMail: true }); }
    catch (error) { throw replaceFailure(error, { sender, environment, again }); }
    store.report(`Mail is on: set ${sender.replace.join(', ')} on this environment's Worker to the relay sender's settings as one new version.`, { names: sender.replace });
   }
   // A form's declared bot-check widget: made under this deploy's access, or one line naming what is missing.
   step = 'form bot check';
   const turnstile = await deployTurnstile({ declaration, owner, state, env, store, again, businessConnection, addSecret: value => { redaction.addSecrets([value]); store.addSecrets?.([value]); } });
   if (deployed.origin) {
    step = 'check browser entry pages';
    const paths = await deployEntryPaths({ root, declaration, adapter, setupManifest });
    await checkHostedEntry({ origin: deployed.origin, paths, options, signal, redact: redaction.redact });
   }
   // The upload listed these; a sender or widget made after it may have set some.
   const setSince = [...(sender?.replace ?? []), ...(turnstile?.status === 'created' ? Object.values(turnstileNeed(declaration)) : [])];
   const optionalUnset = (deployed.optionalUnset ?? []).filter(name => !setSince.includes(name));
   if (optionalUnset.length) store.report(`Optional secrets not set: ${optionalUnset.join(', ')}. The application runs without them; set one later with ${again} --set-secret NAME.`, { names: optionalUnset });
   const withoutFiles = deployed.bucketsLeftOut ?? [];
   if (withoutFiles.length) store.report(`Deployed without file storage (${withoutFiles.join(', ')}): the application runs, and it says so where it needs a file. To add storage, turn on R2 in your Cloudflare dashboard if it is off, then run ${again} once more. Everything already in the application stays as it is.`, { names: withoutFiles });
   store.report(`Your application is live on your Cloudflare account at ${deployed.origin}.`);
   if (deployed.publicWorker) store.report(`Its public Worker ${deployed.publicWorker.worker} serves at ${deployed.publicWorker.origin}.`);
   // The app claims the OWNER_EMAIL the Worker holds: the local one only when this run uploaded it.
   const email = declared(claim?.emailField);
   const named = !email ? '' : deployed.sentSecrets.includes(email.binding) && env[email.environment] ? ` (${env[email.environment]})` : ` (the ${email.binding} already set on the Worker)`;
   if (claimed) store.report(`${claimed === 'claimed' ? 'Claimed the hosted owner' : 'The hosted owner was already claimed and was kept'}${named}; the one-time setup token was removed. ${mailOff ? mailOffNotice(mailOff, environment, liveSecrets) : `Sign in by email at ${deployed.origin}.`}`, { names: mailOff?.credentialNames });
   else if (mailOff) store.report(mailOffNotice(mailOff, environment, liveSecrets), { names: mailOff.credentialNames });
   return { deployed: true, origin: deployed.origin, ...(deployed.publicWorker ? { publicWorker: deployed.publicWorker } : {}), ...(claimed ? { owner: claimed } : {}), ...(turnstile ? { turnstile } : {}), ...(withoutFiles.length ? { bucketsLeftOut: withoutFiles } : {}), dependenciesLinked: true };
  } catch (error) {
   const saving = step === 'save generated secrets';
   // The kit verified the upload identity before refusing the mail change.
   // Keep the refusal without recommending another deploy or removal.
   if (step === 'deploy' && error instanceof RerError && error.firstClaim === 'unfinished') {
    const status = pending ? ` The recorded ${pending.publicWorker ? 'public Worker' : 'Worker'} upload is still pending verification.` : '';
    throw refuse(`The first owner claim is not finished. Changing mail settings cannot establish ownership.${status}\n${keepRecord}\nPut back the mail settings of the first deploy, then run the same deploy again from the same commit: ${again}\nIt uploads nothing while that first version is live and finishes the claim.`);
   }
   if (error instanceof RerError && !saving && !(pending && step === 'deploy')) throw error;
   if (step === 'deploy' && pending && !error.receipt && error instanceof Error) {
    if (pending.worker) error.unverifiedUpload = true;
    if (pending.unidentified) error.unidentifiedFirstUpload = true;
    if (pending.publicWorker) error.unverifiedPublicWorker = true;
   }
   const { commandFailure } = await shared('failures.mjs');
   const unfinished = unfinishedPutBack(error, putBackAgain(options), retry);
   if (unfinished) throw commandFailure(redaction.redact(unfinished));
   const d1Import = deployDiagnostic(error,redaction.redact)?.d1Import;
   const advice = await collisionNote({ error, root, environment, redact: redaction.redact });
   const message = failureText({ error, step, environment, created, again, retry, secretChange: Boolean(change.length && !options.remove), deployed, advice, redact: redaction.redact });
   throw commandFailure(message, { ...(d1Import ? {d1Import} : {}), interruptedDeploy:signal?.aborted && Boolean(error.readiness || deployed) && ['deploy','health','inspect Worker'].includes(step) });
  }
 }, { declaration: defaultPath, managesHostedOwner: true, usesOwnerDeployKit: true, acceptsDeployBrand: true, acceptsDeployAnswers: true });
}

// The replace step failed after the upload: say the exact command that finishes it. The relay's settings are public; the
// key is not, so when the Worker's own key is among those to replace (a dead one) the way on is to revoke and deploy again.
function replaceFailure(error, { sender, environment, again }) {
 const { tool, unbound = [] } = sender, cause = error instanceof RerError ? error.message : 'the Worker secret change failed';
 // The new key lives only on the Worker, so no secret change can finish this by hand: a fresh sender from a plain deploy
 // does. Without the relay URL on the Worker, that deploy reads the held key as the owner's own: it goes first.
 const revoke = `Revoke the new sender with ${rerInvocation()} business call mail.sender.revoke --tool "${tool}"`;
 const finish = unbound.includes('MAIL_RELAY_URL')
  ? `${revoke}, remove its key with ${again} --unset-secret MAIL_API_KEY, then ${again} to issue another.`
  : `${revoke}, then ${again} to issue another.`;
 return new RerError('safety_refusal', `The deploy is live, but turning Run Edit Run's relay mail on did not finish (${cause}). ${finish} Until then mail stays off.`, 4);
}

// --pair needs the whole pairing app.pair gives before any provider request: the trust is one unit.
function pairingChangeInputs(declaration, env, again) {
 const absent = pairedBindings.filter(name => !env[name]?.trim());
 if (absent.length) throw missing(`--pair applies the Business pairing app.pair gives (its trust_env_file: ${pairedBindings.join(', ')}); ${absent.join(', ')} ${absent.length > 1 ? 'are' : 'is'} not set. Add that file's lines to the environment or an --env-file (owned, mode 0600), then run ${again} --pair again. Nothing was changed.`);
 pairingDoor(declaration, env, again);
}

// The import switch a pairing changes on the same version, when the caller names one.
function pairingDoor(declaration, env, again) {
 try {
  const { vars, doorSource } = ownerPairingInputs(env, Array.isArray(declaration.secrets) ? declaration.secrets : []);
  return doorSource === 'explicit' ? vars[importDoor] : undefined;
 } catch (error) {
  if (error.code !== 'invalid-import-door-value') throw error;
  throw invalid(`${error.message} Correct it, or leave it out to keep the setting the Worker holds, then run ${again} --pair again. Nothing was changed.`);
 }
}

// Every secret named in --set-secret or --unset-secret is declared, and each one set has its
// value, before any provider request: a group of secrets is changed whole or not at all.
function secretChangeInputs(declaration, options, env, again) {
 const declared = Array.isArray(declaration.secrets) ? declaration.secrets : [], flag = options.setSecret ? '--set-secret' : '--unset-secret';
 const named = (options.setSecret ?? options.unsetSecret).split(',');
 const undeclared = named.filter(name => !declared.some(item => item?.binding === name));
 if (undeclared.includes(importDoor)) throw invalid(`${importDoor} is an on/off setting that changes with the pairing, not with ${flag}. Put ${importDoor}=on (or off) beside the pairing lines app.pair gives (its trust_env_file) in the --env-file, then run ${deployAgain(options)}${options.envFile ? '' : ' --env-file FILE'} --pair. Nothing was changed.`);
 if (undeclared.length) throw invalid(`${flag} names ${undeclared.join(', ')}, which the deploy declaration does not list as ${undeclared.length > 1 ? 'secrets' : 'a secret'}${declared.length ? ` (it declares ${declared.map(item => item.binding).join(', ')})` : ''}. ${switchableDeclarationHelp()} Nothing was changed.`);
 if (!options.setSecret) return;
 const absent = named.map(name => declared.find(item => item.binding === name).environment).filter(name => !env[name]?.trim());
 if (absent.length) throw missing(`${flag} ${options.setSecret} needs a value for each secret; ${absent.join(', ')} ${absent.length > 1 ? 'are' : 'is'} not set. Set ${absent.length > 1 ? 'them' : 'it'} in the environment or in an --env-file file (owned, mode 0600, one line per secret), then run ${again} ${flag} ${options.setSecret} again. Nothing was changed.`);
 // A sender that would fail the deploy check is not bound by a secret change either: a later redeploy trusts what the Worker holds.
 const from = declared.find(item => item.binding === 'MAIL_FROM' && named.includes('MAIL_FROM'));
 if (from && env[from.environment]?.trim() && !realSender(env[from.environment])) throw refuse(`${senderProblem(env[from.environment], `${from.environment} in your environment or --env-file`, `Set ${from.environment} in your environment or owned 0600 --env-file`, `${again} ${flag} ${options.setSecret}`)} Nothing was changed.`);
 checkMailSecretChange(declaration, named, env, again);
}

// The address lookup runs before the build and can fail before the kit takes its lock.
function pendingFailure(pending, error, again) {
 const reason = workersScopeMessage(error) ?? (/^[a-z][a-z0-9-]{0,80}$/.test(error.message) ? error.message : error.uncertainMail ? 'its email grant could not be confirmed' : 'settings unavailable');
 return `Could not verify the pending ${pending.publicWorker ? 'public Worker' : 'Worker'} upload (${reason}).\n${finishPending(pending, again, error)}`;
}

const finishPending = (pending, again, error) => (pending.unidentified ? unidentifiedFirstUpload : error?.uncertainMail ? confirmMail : pending.publicWorker ? finishPublicWorker : finishUpload)(again);

// A custom hook can propagate a kit error without returning its deployment.
// Use the same redacted observations before any hook-specific recovery advice.
export function unverifiedHookFailure(error, redact, again) {
 if (!(error instanceof Error)) return;
 if (error.secretChange) return mutationReadinessFailure(error, redact, again);
 const diagnostic = deployDiagnostic(error, redact);
 if (!unverifiedKitFailure(error, diagnostic, 'deploy')) return;
 return failureText({error, step:'deploy', created:diagnostic?.created ?? [], again, redact, diagnostic});
}

function unverifiedKitFailure(error, diagnostic, step) {
 return error.unverifiedPublicWorker || error.unverifiedUpload || error.scheduleUpdate ||
  diagnostic?.code === 'cron-readback-mismatch' || step === 'deploy' && (error.readiness || diagnostic?.step === 'health');
}

// Report the failing step and confirmed effects. A failed verification can leave a serving Worker.
function failureText({ error, step, environment, created, again, retry, secretChange, deployed, advice, redact, diagnostic = deployDiagnostic(error, redact) }) {
 const at = step === 'deploy' ? diagnostic?.step ?? 'prepare deploy' : step;
 // The kit reports health after recording the activation. The command then
 // checks health independently and inspects the Worker, including on unchanged builds.
 const mismatch = diagnostic?.code === 'cron-readback-mismatch';
 const saving = step === 'save generated secrets';
 const unverified = Boolean(saving || unverifiedKitFailure(error, diagnostic, step) || at === 'health' || at === 'inspect Worker');
 if (!unverified && ownerTargetFailure(error)) return redact(ownerTargetFailure(error));
 if (step === 'plan removal') return redact(`rer could not read what --remove would delete (${diagnostic?.code ?? error.message}${providerFailure(error, redact) ? `: ${providerFailure(error, redact)}` : ''}). Nothing was deleted.`);
 if (step === 'remove') {
  const remaining = error.remaining;
  if (error.message === 'nothing-to-remove') return `There are no recorded resources to remove; nothing was removed.`;
  const cause = diagnostic?.code ?? error.message;
  if (error.resource?.startsWith('worker:') && ['resource-name-collision', 'owned-resource-replaced'].includes(cause)) {
   const reason = cause === 'resource-name-collision' ? 'the deployment record never started creating that Worker' : 'its active deployment no longer matches this record';
   const recovery = cause === 'owned-resource-replaced' ? ` ${workerReplacementRecovery(again, error)}` : '';
   return redact(`Removal stopped (${cause}): rer could not prove it owns ${error.resource} because ${reason}. The Worker and remaining data were left in place. Inspect the Worker in Cloudflare and keep this deployment record.${recovery}`);
  }
  const count = !Array.isArray(remaining) ? 'the remaining resource count could not be read' : remaining.length ? `${remaining.length} resources remain (${remaining.join(', ')})` : 'nothing recorded was seen to remain, but the final read-back did not finish';
  const detail = providerFailure(error, redact);
  const failed = error.failed?.map(item => `${item.resource}: ${providerFailure(item.error, redact) ?? item.code}`).join('; ');
  const removed = Array.isArray(error.removed) ? error.removed.join(', ') || 'nothing' : 'nothing confirmed';
  return redact(`Removed ${removed}. Removal failed: ${count}; run ${retry} again.${cause === 'remove-incomplete' ? '' : ` Cause: ${cause}${detail ? ` (${detail})` : ''}.`}${failed ? ` ${failed}.` : ''}`);
 }
 const code = saving && /^E[A-Z0-9_]{1,63}$/.test(error.code) ? error.code : diagnostic?.code ?? (/^[a-zA-Z0-9_-]{1,120}$/.test(error.message) ? redact(error.message) : 'deploy-failed');
 const resource = diagnostic?.resource ?? (error.resource ? redact(String(error.resource)) : undefined);
 const scope = workersScopeMessage(error, unverified ? undefined : redact);
 if (!unverified) {
  const setup = hostedSetupFailure(error, { origin: deployed?.origin, again });
  if (setup) return redact(setup);
  const readiness = mutationReadinessFailure(error, redact, again);
  if (readiness) return readiness;
  const limitsMessage = workerLimitsMessage(code);
  if (limitsMessage) return limitsMessage;
  const secrets = scope ?? secretFailureMessage(error) ?? secretChangeMessage(error, again, retry);
  if (secrets) return secrets;
  if (code === 'nothing-to-remove') return `The deployment record selected by ${again} has no resources that rer owns, so --remove deletes nothing.`;
  if (code === 'owner-token-retirement-failed') return `The application is deployed at ${deployed?.origin}; owner ${error.owner}; setup token retirement failed (${redact(String(error.cause))}${providerFailure(error,redact) ? `; ${providerFailure(error,redact)}` : ''}). Run ${again} --unset-secret ${error.tokenKey ?? 'SETUP_TOKEN'} using the same environment credentials, or run ${again} again to finish.`;
  if (code === 'owner-claim-failed') return `The application is deployed at ${deployed?.origin}, but claiming its owner failed: ${redact(String(error.cause))}. Owner claim and setup token retirement are not confirmed; run ${again} again using the same environment credentials to finish.`;
  if (code === 'resource-not-listed') return `Deploy stopped at ${at}: ${resource} was created, but Cloudflare's account listing still does not show it after two minutes. Nothing was uploaded.\nResources created this attempt: ${created.join(', ') || 'none'}.\nRun ${again} again once the listing catches up: it reuses ${resource}. To delete what this environment created instead: ${again} --remove.`;
 }
 // The activation is recorded and only a read stayed without an answer: that is no failed deploy, and no passed check.
 const unanswered = code === 'provider-transport-failed' && ['health', 'inspect Worker'].includes(at) && !error.unverifiedUpload && !error.unverifiedPublicWorker && Boolean(error.receipt?.changed || deployed);
 const lines = [`Deploy ${unanswered ? 'not confirmed' : 'failed'} at ${at}: ${code}${resource ? ` (${resource})` : ''}${diagnostic?.providerCodes?.length ? ` (provider ${diagnostic.providerCodes.join(', ')})` : ''}.`];
 if (unanswered) lines.push(redact(unansweredCheck(deployed?.origin ?? error.receipt?.origin)));
 // A refused plan entry: the rule it broke and where the declaration declares it (names only).
 if (typeof error.detail === 'string') lines.push(redact(error.detail));
 const need = accountNeed(error);
 if (need) lines.push(need);
 const observed = error.readiness ?? (deployed?.propagation?.uploaded ? deployed.propagation.window?.conditions : undefined);
 if (observed && unverified) lines.push(redact(readinessEvidence(observed)));
 const asset = assetFailure(error, redact);
 if (asset) lines.push(`${asset}.`);
 const transport = providerFailure(error, redact, {readOnly:unverified});
 if (transport) lines.push(`${transport}.`);
 if (diagnostic?.output && diagnostic.output !== '(no provider output)') lines.push(`First redacted output lines:\n${diagnostic.output}`);
 lines.push(`Resources created this attempt: ${created.join(', ') || 'none'}.`);
 if (at === 'save Worker upload intent') {
  lines.push(`Could not save upload intent. This attempt did not send the ${error.unverifiedPublicWorker ? 'application ' : ''}Worker PUT. Keep the existing deployment record and check the local file before making changes.`);
  if (!unverified) return lines.join('\n');
 }
 if (unverified) {
  if (saving) lines.push(`Could not confirm saving the generated values in ${savedSecretsFile(environment)}. The Worker may hold them. Preserve any existing private file.`);
  if (error.unverifiedPublicWorker) lines.push('The companion public Worker has not been fully verified. Check its deployment and bindings separately.');
  if (scope) lines.push(scope);
  if (mismatch) lines.push("The Worker's live schedules do not match the declaration.");
  else if (error.scheduleUpdate === 'uncertain') lines.push('The schedule update may have taken effect.');
  else if (error.scheduleUpdate === 'accepted') lines.push('Cloudflare accepted the schedule update.');
  if (error.unverifiedUpload) lines.push('A Worker upload is pending verification. Its recorded intent alone does not confirm activation.');
  else if (error.receipt?.changed || deployed?.changed) lines.push('rer recorded the Worker activation.');
  if (error.receipt?.health?.ok || deployed) lines.push('The application Worker passed its initial health check.');
  if (step === 'inspect Worker') lines.push('The independent health check also passed. Final inspection did not finish.');
  // A refusal rer raised itself says its reason in words, not as a code.
  if (error instanceof RerError) lines.push(redact(error.message));
  const foreign = ['owned-resource-replaced', 'uncertain-resource-create'].includes(code) && resource?.startsWith('worker:');
  const next = !again ? () => ownHook : error.unidentifiedFirstUpload ? unidentifiedFirstUpload : error.uncertainMail ? confirmMail : foreign ? foreignVersion
   : error.unverifiedPublicWorker ? finishPublicWorker : error.unverifiedUpload ? finishUpload : unanswered ? finishUnanswered : finishChecks;
  if (next === finishUpload && error instanceof RerError) lines.push('Resolve that first.');
  lines.push(next(again));
  return lines.join('\n');
 }
 // Cloudflare refused this upload, so nothing changed. The record still holds its intent, and the next run settles it.
 if (at === 'upload Worker' && again && !secretChange && definiteProviderRefusal(error)) return [...lines, 'Cloudflare refused this upload, so it changed nothing. Fix the cause first.', finishUpload(again)].join('\n');
 const migration = migrationFailure(error, again);
 if (migration) lines.push(redact(migration));
 if (code !== 'uncertain-migration-claim' && !error.unconfirmedClaim && !error.absentMigrations) lines.push(recovery({ code, at, resource, again, retry, secretChange, advice, error }));
 return lines.join('\n');
}

// Observed phases are evidence, never a substitute for the final identity check.
function readinessEvidence({ route, schedules, health, asset }) {
 const observations = [];
 if (route) observations.push(route === 'on' ? 'the workers.dev route was on' : 'the Worker has no public route');
 if (schedules) observations.push(schedules.length ? `schedules ${schedules.join(', ')} were applied` : 'no schedules are declared');
 if (health) observations.push(`/health: ${health}`);
 if (asset) observations.push(`the built asset answered HTTP ${asset}`);
 return 'Observed before verification stopped: ' + (observations.join('; ') || 'no confirmed readiness checks') + '.';
}

function recovery({ code, at, resource, again, retry, secretChange, advice, error }) {
 const remove = `${again} --remove`, removing = retry === remove;
 if (code === 'provider-incomplete-pagination') return `Cloudflare did not supply a complete list. Inspect the named GET call in Cloudflare, resolve its missing continuation, then run ${retry} again with the same account and environment. Keep the deployment record so rer can reuse its resources.`;
 if (code === 'owned-resource-replaced' && resource?.startsWith('worker:')) return workerReplacementRecovery(again, error);
 if (code === 'resource-name-collision') return advice;
 if (code === 'owned-resource-replaced') return `rer refuses to change a resource that was replaced after it created it; nothing was changed. Do not remove the other resource. For a separate deployment, choose another --environment name.`;
 // A lost create answer: the resource may exist, and rer cannot prove it made it.
 if (code === 'uncertain-resource-create' && resource && !resource.startsWith('worker:')) return `Found ${resource} at a pending create name, but its creation response and provider identity were not recorded. rer preserved the resource and deployment record without deleting, adopting or recreating it. This create cannot be safely repeated from its name alone. Inspect its ownership in Cloudflare before proceeding; keep any data. ${resource.startsWith('d1:') || resource.startsWith('kv:') ? `If it is the empty resource from this interrupted run and you want to discard this deployment, ${remove} verifies emptiness before removing it and the other recorded resources.` : 'This resource cannot be automatically removed without confirmed ownership.'}`;
 if (resource && (code === 'uncertain-resource-create' || code === 'provider-transport-failed' && at.startsWith('create '))) {
  if (resource.startsWith('worker:')) return `Possibly created: ${resource}. The answer to its first upload was lost, and the live Worker does not carry the build fingerprint and rer-deploy message recorded before that upload, so rer cannot prove it is its own and changed nothing (a Worker that carries them is adopted automatically by ${again} and by ${remove}). Inspect it in the Cloudflare dashboard: if it is the Worker from the interrupted run and its Durable Object data is disposable, delete it, then run ${retry} again.`;
  return `Possibly created: ${resource}. The provider's answer to its create was lost, so rer cannot prove it made it. Inspect it in the Cloudflare dashboard: if it exists and is the empty one from the interrupted run, delete it, then run ${retry} again.${removing || resource.startsWith('queues:') ? '' : ` Or run ${remove}: it deletes it once it confirms it is empty, together with everything else this environment created.`}`;
 }
 if (code === 'uncertain-resource-not-empty') return `Possibly created: ${resource}, but it holds data, so it may not be the one rer's interrupted run made and rer will not delete it. Inspect it in the Cloudflare dashboard; delete it yourself only if its data is disposable, then run ${retry} again.`;
 if (code === 'uncertain-resource-unverifiable') return `Possibly created: ${resource}. rer cannot read whether a queue holds messages, so it will not delete it. Inspect it in the Cloudflare dashboard: if it is the empty one from the interrupted run, delete it, then run ${retry} again.`;
 if (code === 'changed-or-uncertain-migration-history') return `${resource ?? 'A D1 database'} holds migration history this build does not match: a migration changed or missing since it was applied, or an unconfirmed one that is not this build's next migration; rer never guesses migration history. Inspect it in the Cloudflare dashboard: if it is the empty one from this interrupted first deploy, delete it with ${remove} (that deletes everything this environment created), then run ${again} again. If it holds data, do not edit d1_migrations: deploy the commit whose migrations match it, or record the changed migration as a reviewed rewrite (deploy-kit README, Migration safety), then run ${again} again.`;
 if (removing) return `Fix the cause, then run ${retry} again.`;
 if (secretChange) return `Fix the cause, then run ${retry} again; a plain ${again} does not make this change.`;
 return `Fix the cause, then run ${again} again: it continues with what was created. To delete what this environment created instead: ${remove}.`;
}
