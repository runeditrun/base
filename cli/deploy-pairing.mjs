import { join } from 'node:path';
import { refuse } from './errors.mjs';
import { cloudflare } from '../modules/deploy-kit/provider.mjs';
import { ownerStateTarget, withScopeHints, workerSettings } from '../modules/deploy-kit/owner.mjs';
import { refuseOtherPairing } from '../modules/deploy-kit/retained-pairing.mjs';
import { publicOrigin } from '../modules/deploy-kit/public-origin.mjs';
import { hasPairingTrust, pairedBindings, pairingTrust } from '../modules/deploy-kit/pairing-inputs.mjs';

/** Unpairing while the caller still supplies the pairing would last only until the next deploy. */
export function unpairInputs(env) {
 const given = Object.keys(pairingTrust(env));
 if (given.length) throw refuse(`--unpair removes the Business pairing, but ${given.join(', ')} ${given.length > 1 ? 'are' : 'is'} set in the environment or --env-file, so a later deploy would pair this environment again. Remove ${given.length > 1 ? 'them' : 'it'} there, then run the same command again. Nothing was built or uploaded.`);
}

// The pairing the environment's Worker holds as variables. A custom hook replaces the Worker's variables with its inputs.
async function servingPairing({ root, declaration, environment, state, env, signal }) {
 const api = withScopeHints(cloudflare({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, requestSignal: () => signal }));
 const { worker } = await ownerStateTarget(api, { project: declaration.project, environment, statePath: join(root, state ?? join('.rer', 'deploy', `${environment}.json`)) });
 const rows = (await workerSettings(api, worker))?.bindings ?? [];
 return pairingTrust(Object.fromEntries(rows.filter(row => row.type === 'plain_text' && pairedBindings.includes(row.name)).map(row => [row.name, row.text])));
}

/** Hand a custom hook the pairing its live Worker holds, unless the caller supplies one. The returned check runs after the
 * hook: a hook that binds no pairing took the tool off its business, and its deploy must not pass as complete. */
export async function keepHookPairing(context, { again, unpair }) {
 if (unpair) return async state => {
  if (hasPairingTrust(await servingPairing({ ...context, state }))) throw refuse('The new version is live, but this deploy hook kept the Business pairing, so the tool is still paired with its business. Remove the pairing settings from what the hook binds, then deploy with --unpair again.');
 };
 const held = await servingPairing(context);
 if (!hasPairingTrust(held)) return async () => {};
 if (!hasPairingTrust(context.env)) Object.assign(context.env, held);
 else refuseOtherPairing(held, pairingTrust(context.env), context.environment, publicOrigin(context.declaration, context.env));
 return async state => {
  const serving = await servingPairing({ ...context, state });
  const lost = Object.keys(held).filter(name => !Object.hasOwn(serving, name));
  if (lost.length) throw refuse(`The new version is live, but this deploy hook left out the Business pairing the Worker held (${lost.join(', ')}), so the tool is off its business. Put it back without another build: ${again} --pair, with the trust_env_file app.pair gives as its --env-file.`);
 };
}
