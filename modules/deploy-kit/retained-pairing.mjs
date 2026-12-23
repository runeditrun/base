import { refuse } from '../../cli/errors.mjs';
import { sameDeployment } from './owner.mjs';
import { hasPairingTrust, importDoorSource, pairedBindings, pairingTrust, pairingTrustSource } from './pairing-inputs.mjs';
import { stable, validatePlan } from './validation.mjs';

/** An upload replaces every variable, so a deploy that is given no pairing plans the one its Worker holds. The live
 * pairing also wins over one saved in this checkout, which can be older: a Worker that holds none was taken off its
 * business since, so the saved one is left out. A given pairing replaces the whole of it.
 * Trust an older deploy bound as secrets stays by itself: an upload keeps the secrets a Worker holds. */
export function retainPairing(plan, existing, receipt, environment) {
  if (hasPairingTrust(plan.vars) && plan[pairingTrustSource] !== 'saved') return plan;
  const recorded = existing && receipt?.provider && sameDeployment(existing, receipt.provider) ? pairingTrust(receipt.config?.vars) : {};
  const rows = [...existing?.settings.bindings ?? [], ...existing?.version?.resources?.bindings ?? [],
    ...Object.entries(recorded).map(([name,text]) => ({name,type:'plain_text',text}))].filter(row => pairedBindings.includes(row.name));
  const held = rows.filter(row => row.type === 'plain_text');
  if (!held.length && (rows.length || !existing || !hasPairingTrust(plan.vars))) return plan;
  const readings = new Set(rows.map(row => stable({name:row.name,type:row.type,text:row.text ?? null})));
  if (held.length < rows.length || readings.size > new Set(rows.map(row => row.name)).size) {
    throw refuse(`The Business pairing Worker ${plan.worker} holds cannot be read with certainty, and this deploy would replace it. Nothing was uploaded. Apply the pairing again with rer deploy --environment ${environment} --env-file FILE --pair, where FILE is the trust_env_file app.pair gives, then deploy again.`);
  }
  const kept = Object.fromEntries(held.map(({name,text}) => [name,text]));
  const vars = Object.fromEntries(Object.entries(plan.vars).filter(([name]) => !pairedBindings.includes(name)));
  return Object.defineProperty(validatePlan({...plan, vars:{...vars,...kept}, secrets:plan.secrets.filter(({binding}) => !Object.hasOwn(kept,binding))}),
    importDoorSource, {value:plan[importDoorSource]});
}
