import { deployEnvironment, deployAgain, putBackAgain } from './deploy-inputs.mjs';
import { committedSource } from './deploy-source.mjs';
import { hookOrigin, waitForSource } from './deploy-hook.mjs';
import { hookState } from './deploy-hook-record.mjs';
import { checkHostedSetup } from './deploy-setup.mjs';
import { checkHostedEntry, deployEntryPaths } from './deploy-entry.mjs';
import { workersScopeMessage } from './deploy-secret-error.mjs';
import { settingKinds } from './deploy-settings.mjs';
import { withoutLocalSettings } from './local-env.mjs';
import { RerError } from './errors.mjs';
import { shared } from './shared.mjs';
import { main as owner, withDeployProgress } from '../modules/deploy-kit/owner-cli.mjs';
import { pairingProof } from '../modules/deploy-kit/pairing-proof.mjs';
import { ownerTargetFailure, providerFailure, unfinishedPutBack } from '../modules/deploy-kit/diagnostics.mjs';

/* `rer deploy --version-only` and `rer deploy --put-back VERSION_ID` keep the ownership record.
 * Native hooks change the serving version. The owner kit can also detach consumers added by
 * the version being replaced, using the two completed deployment receipts.
 * rer then reads that record back against the serving Worker, waits until /health names the
 * recorded commit and version, and checks setup and the browser entry pages. No owner claim,
 * setup token, secret or dependency link runs: the installation already has them. */

export async function versionOnlyDeploy(context) {
 const { adapter, root, options, store, signal, setupManifest, settings, localOnlyKeys = [], declaration, declarationPath, operationToken, kitPutBack } = context;
 const environment = options.environment ?? 'production';
 const putBack = options.putBack;
 const again = deployAgain(options);
 // An update publishes this checkout's last commit; a put-back serves the commit its record names.
 const sourceSha = putBack ? undefined : committedSource(root, options);
 const { env } = await deployEnvironment({ root, options, declaration, setupManifest, adapter, settings, localOnlyKeys });
 const { createRedaction } = await shared('redaction.mjs');
 const redaction = createRedaction();
 for (const value of (await settingKinds({ declaration, setupManifest })).privateValues(env)) { redaction.addSecrets([value]); store.addSecrets?.([value]); }
 const redact = value => store.redact?.(redaction.redact(value)) ?? redaction.redact(value);
 let step = putBack ? 'put back the recorded version' : 'update the serving version';
 try {
  const kit = async (verb, extra = []) => {
   const record = await hookState(root, environment);
   return owner([verb, '--declaration', declarationPath, '--environment', environment,
    ...(record ? ['--state', record] : []), ...extra], env, { cwd: root, localOnlyKeys, signal });
  };
  let deployed;
  if (kitPutBack) {
   deployed = await withDeployProgress(line => store.report(line), () => kit('put-back', ['--version', putBack]), 'Putting back the recorded application version');
  } else {
   const saved = { ...process.env };
   try {
    // A version-only update keeps the pairing its Worker holds, so the hook gets no proof secret to bind.
    const { [pairingProof]: _, ...hookEnv } = env;
    Object.assign(process.env, hookEnv);
    // The hook builds and uploads by itself: it never sees the checkout's local settings.
    deployed = await withoutLocalSettings(root, { settings: [...(Array.isArray(adapter.settings) ? adapter.settings : []), adapter.hooks?.secrets?.file], operationToken },
     () => withDeployProgress(line => store.report(line), () => adapter.deploy({ ...context, input: {} }), putBack ? 'Putting back the recorded application version' : 'Updating the application version'));
   } finally {
    for (const key of Object.keys(process.env)) if (!Object.hasOwn(saved, key)) delete process.env[key];
    Object.assign(process.env, saved);
   }
  }
  const origin = hookOrigin(deployed, again);
  step = 'verify the deployment record';
  const state = await kit('inspect');
  if (state.origin !== origin) throw new Error(`the deploy hook reported ${origin}, but the deployment record names ${state.origin}`);
  if (deployed.versionId !== undefined && deployed.versionId !== state.versionId) throw new Error(`the deploy hook reported Worker version ${deployed.versionId}, but version ${state.versionId} serves`);
  if (deployed.deploymentId !== undefined && deployed.deploymentId !== state.deploymentId) throw new Error('the serving deployment changed during put-back verification');
  if (!putBack && state.sourceSha !== sourceSha) throw new Error(`the deployment record names commit ${state.sourceSha ?? 'none'}, not this checkout's ${sourceSha}`);
  if (putBack && state.versionId !== putBack) throw new Error(`the requested put-back version is ${putBack}, but Worker version ${state.versionId} serves`);
  if (putBack && typeof state.sourceSha !== 'string') throw new Error('the deployment record names no commit for the version that serves');
  step = 'wait for the serving version';
  await waitForSource({ origin, sourceSha: state.sourceSha, versionId: state.versionId, again, signal });
  step = 'verify hosted setup';
  await checkHostedSetup({ origin, claimed: state.ownerClaim?.outcome, signal });
  step = 'check browser entry pages';
  await checkHostedEntry({ origin, paths: await deployEntryPaths({ root, declaration, adapter, setupManifest }), options, signal, redact });
  const unchanged = deployed.unchanged === true;
  const previousVersionId = state.previousVersionId;
  const restore = previousVersionId && adapter.deploy.acceptsPutBackVersion ? deployAgain({ ...options, versionOnly: false, putBack: previousVersionId }) : undefined;
  const kept = kitPutBack ? 'Routes, schedules, D1 data and Queue messages were kept. Consumers added by the replaced version are detached.'
   : 'Routes, custom domains, schedules, queue consumers, secrets, the import setting and the D1 data were kept.';
  store.report(`${unchanged ? 'Already serving' : putBack ? 'Put back' : 'Updated'} ${origin}: Worker version ${state.versionId} serves commit ${state.sourceSha.slice(0, 12)}. ${kept}${restore ? ` To restore the previous version, run ${restore}` : ''}`);
  return { deployed: true, origin, versionId: state.versionId, sourceSha: state.sourceSha, ...(kitPutBack ? { deploymentId:state.deploymentId } : {}), ...(previousVersionId ? { previousVersionId } : {}), ...(putBack ? { putBack: true } : { versionOnly: true }), ...(unchanged ? { unchanged } : {}) };
 } catch (error) {
  if (error instanceof RerError && step === 'check browser entry pages') throw error;
  const { commandFailure } = await shared('failures.mjs');
  if (ownerTargetFailure(error)) throw commandFailure(redact(ownerTargetFailure(error)));
  if (['put-back-settings-unverified', 'put-back-version-not-recorded'].includes(error.code)) throw commandFailure(redact(error.message));
  const unfinished = unfinishedPutBack(error, putBackAgain(options), again);
  if (unfinished) throw commandFailure(redact(unfinished));
  if (error.message === 'put-back-migrations-changed') throw commandFailure(redact(`The put-back stopped at ${step}: put-back-migrations-changed. ${(error.detail ?? 'The serving version changed the database beyond what the recorded version knows').replace(/[.\s]+$/, '')}. The version that serves stays and nothing was changed. To take back only its code, revert that in a new commit that keeps the migration files, then run ${deployAgain({ ...options, putBack: undefined })}`));
  if (error.message === 'workers-subdomain-missing') throw commandFailure(redact(`${putBack ? 'The put-back' : 'The version-only update'} stopped at ${step}. ${workersScopeMessage(error)}`));
  const refused = providerFailure(error, redact);
  if (error.putBackRefused) throw commandFailure(redact(`Cloudflare refused to serve version ${putBack} again (${refused}). The version that served before still serves, its record is unchanged, and rer does not force it. To take back only its code, revert that in a new commit that keeps the migration files, then run ${deployAgain({ ...options, putBack: undefined })}`));
  if (!putBack && error.fullDeploy) {
   const full = deployAgain({ ...options, versionOnly: false });
   throw commandFailure(redact(`The version-only update was refused: ${error.message.replace(/[.\s]+$/, '')}. No migration was applied and the version that served before still serves. A version-only update keeps the installation's settings and databases; to apply this build with the ones it asks for, run ${full}`));
  }
  throw commandFailure(redact(`${putBack ? 'The put-back' : 'The version-only update'} stopped at ${step}: ${error.message}${refused ? ` (${refused})` : ''}. ${error.hookFailure ? '' : `After resolving the cause, retry with ${again}`}`));
 }
}
