import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac } from 'node:crypto';
import { OWNER_PROOF_SECRET, validOwnerProofSecret } from '../owner-claim/owner-proof.mjs';
import { refuse } from '../../cli/errors.mjs';
import { BUSINESS_ASK } from '../business-access/setting.mjs';
import { hasPairingTrust } from './pairing-inputs.mjs';

// The sixth line of a pairing whose company keeps its Cloudflare key to itself: the secret the tool proves its answer to
// the Business with. It belongs to the five trust settings and goes on, moves and comes off with them, but it is the only
// one that is not public, so it is bound as a Worker secret. Cloudflare gives back its name and never its value. The
// deployment record keeps a one-way mark of it, so the same line given again needs no new version; nothing else keeps it.
// It lets nobody in, so it stays where it is while the Business may ask and not enter (business-access.mjs).
export const pairingProof = OWNER_PROOF_SECRET;

// The value given to this command lives here and in the environment object a deploy builds, never in process.env, so a
// project's build scripts and hooks do not inherit it. A CLI and a checkout's own copy of this kit share the one store.
const storeKey = Symbol.for('runeditrun.deploy.pairing-proof');
const given = globalThis[storeKey] ??= new AsyncLocalStorage();
/** Runs `run` with the proof line taken out of these environments; `givenProof()` gives it back to the kit's own. */
export function withPairingProof(environments, run) {
  const value = environments.map(env => env[pairingProof]).find(value => value !== undefined);
  for (const env of environments) delete env[pairingProof];
  return given.run(value, run);
}
export const givenProof = () => given.getStore() === undefined ? {} : {[pairingProof]:given.getStore()};

/** The proof line among these settings, or undefined. One that is no such value, or that stands without the lines
 * app.pair gives it with, is refused, and never shown. */
export function proofInput(env) {
  const value = env[pairingProof]?.trim();
  if (!value) return undefined;
  if (!validOwnerProofSecret(value)) throw refuse(`${pairingProof} in the environment or --env-file is not the value app.pair gives (43 characters). Take the line from its trust_env_file as it is. Nothing was changed.`);
  if (!hasPairingTrust(env)) throw refuse(`${pairingProof} is one of the lines app.pair gives together, and the others are not in the environment or --env-file. Give all the lines of its trust_env_file, or none to keep the pairing the Worker holds. Nothing was changed.`);
  return value;
}

/** What the record keeps of a value: enough to know the same one again, and no way back to it. */
export const proofMark = value => createHmac('sha256', value).update('rer-deploy pairing proof').digest('hex').slice(0, 32);
export const validProofMark = mark => typeof mark === 'string' && /^[0-9a-f]{32}$/.test(mark);

const bound = live => [...live?.settings?.bindings ?? [], ...live?.version?.resources?.bindings ?? []];
export const holdsProof = live => bound(live).some(row => row.name === pairingProof);

/** The proof's part of a pairing change on a copy of the live version (owner-secret.mjs): set to the given value, or
 * taken off where a pairing that has none replaces one that did, or where the pairing ends. Undefined when the Worker
 * holds none and none is given, so such a change is what it always was. */
export function proofChange(value, live) {
  if (value !== undefined) return {binding:pairingProof, value};
  return holdsProof(live) ? {binding:pairingProof, plain:true} : undefined;
}
/** Whether the Worker already holds this value, as far as the record can tell. */
export const provenHeld = (value, live, state) => holdsProof(live) && state.ownerProof === proofMark(value);

/** What a full deploy does with the proof: `{value}` binds it, `{}` leaves one out that no pairing is left for, and
 * undefined changes nothing, because an upload keeps the secrets a Worker holds. */
export function plannedProof({env, live, state}) {
  const value = proofInput(env);
  if (value === undefined) return holdsProof(live) && !bound(live).some(row => ['RER_OWNER_CLAIM_INSTALLATION_ID', BUSINESS_ASK].includes(row.name)) ? {} : undefined;
  return provenHeld(value, live, state) ? undefined : {value};
}
/** Whether a deployed Worker shows what `plannedProof` asked for. */
export const showsProof = (proof, worker) => !proof || worker.settings.bindings.some(row => row.name === pairingProof && row.type === 'secret_text') === (proof.value !== undefined);
/** The record after a change that set the proof (`mark`) or took it off. */
export function recordProof(state, mark) {
  if (mark) state.ownerProof = mark; else delete state.ownerProof;
}
