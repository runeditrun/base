import { join } from 'node:path';
import { refuse, RerError } from './errors.mjs';
import { policyOutcome, policyUnfinished } from './pairing-report.mjs';
import { cloudflare } from '../modules/deploy-kit/provider.mjs';
import { ownerStateTarget, withScopeHints, workerSettings } from '../modules/deploy-kit/owner.mjs';
import { refuseOtherPairing } from '../modules/deploy-kit/retained-pairing.mjs';
import { publicOrigin } from '../modules/deploy-kit/public-origin.mjs';
import { providerFailure } from '../modules/deploy-kit/diagnostics.mjs';
import { BUSINESS_ASK, readAsk } from '../modules/business-access/setting.mjs';
import { hasPairingTrust, pairedBindings, pairingTrust } from '../modules/deploy-kit/pairing-inputs.mjs';
import { holdsProof, pairingProof, proofInput } from '../modules/deploy-kit/pairing-proof.mjs';

/** Unpairing while the caller still supplies the pairing would last only until the next deploy. */
export function unpairInputs(env) {
 const given = [...Object.keys(pairingTrust(env)), ...(env[pairingProof]?.trim() ? [pairingProof] : [])];
 if (given.length) throw refuse(`--unpair removes the Business pairing, but ${given.join(', ')} ${given.length > 1 ? 'are' : 'is'} set in the environment or --env-file, so a later deploy would pair this environment again. Remove ${given.length > 1 ? 'them' : 'it'} there, then run the same command again. Nothing was changed.`);
}

/** The last step of --unpair: `end` clears the agent policy the Business left in the tool, so that the tool's own rules
 * apply at once. The same command finishes a run that stopped before it, and mends a tool unpaired without it. */
export async function endBusinessPolicy(end, { again, deploy, report, redact = text => text, signal }) {
 const result = await end().catch(error => {
  if (signal?.aborted || error instanceof RerError) throw error;
  const reason = [/^[a-z][a-z0-9-]{0,80}$/.test(error.message) ? error.message : 'the provider request failed', providerFailure(error, redact)].filter(Boolean).join('; ');
  throw policyUnfinished(error, { again, deploy, reason });
 });
 for (const line of policyOutcome(result)) report(line);
 return Boolean(result.ended);
}

// The pairing the environment's Worker holds: `trust` as variables, and whether it holds a proof secret beside them.
// A custom hook replaces the Worker's variables with its inputs.
async function servingPairing({ root, declaration, environment, state, env, signal }) {
 const api = withScopeHints(cloudflare({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, requestSignal: () => signal }));
 const { worker } = await ownerStateTarget(api, { project: declaration.project, environment, statePath: join(root, state ?? join('.rer', 'deploy', `${environment}.json`)) });
 const settings = await workerSettings(api, worker), rows = settings?.bindings ?? [];
 return { trust: pairingTrust(Object.fromEntries(rows.filter(row => row.type === 'plain_text' && pairedBindings.includes(row.name)).map(row => [row.name, row.text]))), proof: holdsProof({ settings }), ask: rows.find(row => row.name === BUSINESS_ASK && row.type === 'plain_text')?.text };
}

/** Hand a custom hook the pairing its live Worker holds, unless the caller supplies one. The returned check runs after the
 * hook: a hook that binds no pairing took the tool off its business, and its deploy must not pass as complete. */
export async function keepHookPairing(context, { again }) {
 const { trust: held, proof, ask } = await servingPairing(context), given = proofInput(context.env) !== undefined;
 if (ask) return keepHookAsk(context, ask, again);
 if (!hasPairingTrust(held)) return async () => {};
 if (!hasPairingTrust(context.env)) Object.assign(context.env, held);
 else refuseOtherPairing(held, pairingTrust(context.env), context.environment, publicOrigin(context.declaration, context.env), proof && !given);
 return async state => {
  const serving = await servingPairing({ ...context, state });
  const lost = [...Object.keys(held).filter(name => !Object.hasOwn(serving.trust, name)), ...(proof && !given && !serving.proof ? [pairingProof] : [])];
  if (lost.length) throw refuse(`The new version is live, but this deploy hook left out the Business pairing the Worker held (${lost.join(', ')}), so the tool is off its business. Put it back without another build: ${again} --pair, with the trust_env_file app.pair gives as its --env-file.`);
 };
}

/** The same for a tool whose Business may ask and not enter: the hook gets that setting and no pairing line it could bind beside it. */
async function keepHookAsk(context, ask, again) {
 for (const name of pairedBindings) context.env[name] = '';
 context.env[BUSINESS_ASK] = ask;
 return async state => {
  if ((await servingPairing({ ...context, state })).ask !== ask) throw refuse(`The new version is live, but this deploy hook did not bind ${BUSINESS_ASK}, so the tool no longer knows its Business at all: it cannot enter, and it cannot ask or stop your agents either. To link it again, run ${again} --pair with the trust_env_file app.pair gives as its --env-file, then ${again} --business ${readAsk(ask).mode}.`);
 };
}
