import { refuse } from '../../cli/errors.mjs';
import { BUSINESS_ASK, askSetting, readAsk } from '../business-access/setting.mjs';
import { sameDeployment } from './owner.mjs';
import { hasPairingTrust, importDoorSource, pairedBindings, pairingAddress, pairingTrust, pairingTrustSource } from './pairing-inputs.mjs';
import { holdsProof, pairingProof } from './pairing-proof.mjs';
import { stable, validatePlan } from './validation.mjs';

/** A given pairing for another Business, one for an address the tool left, or one that leaves out lines the Worker holds,
 * would take the tool off its business without a word: refuse it before anything is sent. New keys or a new address for the
 * same pairing pass. `address`: the one this deploy gives the app, when that is known. `proof`: whether the Worker holds a
 * proof secret that the given lines leave out (pairing-proof.mjs). */
export function refuseOtherPairing(held, given, environment, address, proof = false) {
  const other = ['RER_OWNER_CLAIM_ISSUER','RER_OWNER_CLAIM_INSTALLATION_ID'].filter(name => held[name] && given[name] && held[name] !== given[name]);
  const absent = [...Object.keys(held).filter(name => !given[name]), ...(proof && Object.keys(held).length ? [pairingProof] : [])];
  const former = !other.length && !absent.length && address && held.RER_OWNER_CLAIM_APP_ORIGIN === address && given.RER_OWNER_CLAIM_APP_ORIGIN !== address;
  if (former) throw refuse(`The pairing lines in the environment or --env-file are for an address this tool has left: its Worker holds the pairing for ${address}, where this deploy serves it. Nothing was uploaded. Take the RER_OWNER_CLAIM_ and RER_BUSINESS_TRUST lines out and run the same deploy again: it keeps the pairing.`);
  if (!other.length && !absent.length) return;
  throw refuse(`${other.length ? `The pairing lines in the environment or --env-file are for another pairing than the one this environment's Worker holds (${other.join(', ')} ${other.length > 1 ? 'differ' : 'differs'})`
    : `The pairing lines in the environment or --env-file leave out ${absent.join(', ')}, which this environment's Worker holds`}. Nothing was uploaded. To keep the tool on the business it has, take the RER_OWNER_CLAIM_ and RER_BUSINESS_TRUST lines out and run the same deploy again. To pair it with another, run rer deploy --environment ${environment} --env-file FILE --pair, where FILE is the trust_env_file app.pair gives: it says first what ends, and changes nothing until you agree.`);
}

/** An upload replaces every variable, so a deploy that is given no pairing plans the one its Worker holds. The live
 * pairing also wins over one saved in this checkout, which can be older: a Worker that holds none was taken off its
 * business since, so the saved one is left out. A given pairing for the same installation replaces the whole of it.
 * Trust an older deploy bound as secrets stays by itself: an upload keeps the secrets a Worker holds. */
export function retainPairing(plan, existing, receipt, environment, proofGiven = false) {
  const asks = [...existing?.settings.bindings ?? [], ...existing?.version?.resources?.bindings ?? []].find(row => row.name === BUSINESS_ASK);
  if (asks) return retainAsking(plan, asks, environment, !proofGiven && holdsProof(existing));
  const serving = [...existing?.settings.bindings ?? [], ...existing?.version?.resources?.bindings ?? []].filter(row => pairedBindings.includes(row.name));
  if (hasPairingTrust(plan.vars) && plan[pairingTrustSource] !== 'saved') {
    refuseOtherPairing(pairingTrust(Object.fromEntries(serving.filter(row => row.type === 'plain_text').map(row => [row.name,row.text]))), pairingTrust(plan.vars), environment, plan[pairingAddress], !proofGiven && holdsProof(existing));
    return plan;
  }
  const recorded = existing && receipt?.provider && sameDeployment(existing, receipt.provider) ? pairingTrust(receipt.config?.vars) : {};
  const rows = [...serving, ...Object.entries(recorded).map(([name,text]) => ({name,type:'plain_text',text}))];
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

/** The owner lets the Business ask here and not enter (business-access.mjs). A deploy never ends that by the way: lines given
 * for the same link renew what the setting holds, and lines for another one are refused. */
function retainAsking(plan, row, environment, proofLeftOut) {
  let text = row.type === 'plain_text' ? row.text : '';
  const {link, carriesWords, since} = readAsk(text) ?? {}, given = pairingTrust(plan.vars);
  if (!link) throw refuse(`${BUSINESS_ASK} on Worker ${plan.worker} cannot be read, and this deploy would replace it. Nothing was uploaded. Take it and the Business's access off with rer deploy --environment ${environment} --unpair, then pair the tool again.`);
  if (hasPairingTrust(given) && plan[pairingTrustSource] !== 'saved') {
    refuseOtherPairing(link, given, environment, plan[pairingAddress], proofLeftOut);
    text = askSetting(given, {carriesWords, since});
  }
  const vars = Object.fromEntries(Object.entries(plan.vars).filter(([name]) => !pairedBindings.includes(name)));
  return Object.defineProperty(validatePlan({...plan, vars:{...vars, [BUSINESS_ASK]:text}, secrets:plan.secrets.filter(({binding}) => !pairedBindings.includes(binding))}),
    importDoorSource, {value:plan[importDoorSource]});
}
