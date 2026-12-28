import { readImportDoor } from './import-door-receipt.mjs';
import { pause } from './cancellation.mjs';
import { randomBytes } from 'node:crypto';
import { assert, identifier } from './validation.mjs';
import { activeWorker } from './worker.mjs';
import { secretNames, validSecretNames } from './owner-secret-names.mjs';
import { waitHealth } from './health-request.mjs';
import { definiteProviderRefusal } from './provider.mjs';
import { readOwnerState, writeOwnerState, withStateLock, withScopeHints, withSettledLists, sameDeployment, refuse, recordSecretChange, settlePendingSecret, unsettledSecret, installerKeys } from './owner.mjs';
import { keepsMailGrant, uploadSecretCopy, verifySecretCopy, deploySecretCopy } from './owner-secret-copy.mjs';
import { observedReadiness, readinessWindow } from './readiness-window.mjs';
import { strandedFirstClaim, unverifiedFirstClaim } from './first-owner-claim.mjs';
import { importDoor, importDoorValue } from './pairing-inputs.mjs';
import { pairingProof, proofChange, proofMark, provenHeld } from './pairing-proof.mjs';
import { BUSINESS_ACCESS } from '../business-access/setting.mjs';
import { claimedOwnerEmail } from './owner-signin.mjs';
import { servesPutBack } from './put-back-settings.mjs';

/** Set (each `value` given) or remove Worker secrets of the owner's last deployment as one
 * new Worker version, then record that version in the state file, so the next deploy
 * recognises its own Worker. A Worker someone else replaced is refused untouched.
 * One secret uses Cloudflare's secret call; several are one copy of the live version
 * (owner-secret-copy.mjs). Every change sets all its secrets or removes all of them.
 * The change is recorded as pending first: if the provider applies it but rer never
 * sees it settle, a later run can recognise its immediate successor (see settlePendingSecret).
 * Both success and ambiguous failure read back for up to `windowMs`. An explicit refusal
 * clears the pending record. An accepted write keeps its intent until confirmed.
 * An ambiguous failure clears it only when readback corroborates that the receipt's
 * deployment is still live. An ambiguous one-secret rotation
 * re-PUTs the value before accepting its successor as proof of the rotation.
 * A removed declared secret is retired: later plans omit it until it is set again.
 * `pairing` checks a Business pairing before anything is written and finishes it on the live version: one that is applied
 * (pairing-move.mjs) or one that ends (pairing-end.mjs), whose plain changes have no value and take each setting off.
 * Its `proof` is the secret that goes with it, if it has one: set or taken off on the same copy (pairing-proof.mjs), or left as it is
 * where the link stays under another name (`keepsProof`, business-access.mjs), which `locks` keeps closed: the value of that secret. */
export async function ownerSecret({api: provider, target, statePath, changes, pairing, expectedProvider, renewFirstClaim = false, automaticMail = false, fetch = globalThis.fetch, healthOptions = {}, settle = {}, windowMs = 30000, clock = () => performance.now(), sleep, signal, notice}) {
  const api = withSettledLists(withScopeHints(provider),{...settle,signal});
  // A delegated change (`write` and no value) is one secret someone else writes with one secret PUT, such as the Business
  // writing a Turnstile widget's secret: rer records it as pending first and adopts the immediate successor as its own.
  const delegated = changes[0]?.write;
  let bindings = changes.map(change => change.binding);
  const plain = changes.some(change => change.plain);
  const present = plain || changes[0]?.value !== undefined || Boolean(delegated);
  assert(bindings.length && bindings.every(identifier) && validSecretNames(bindings), 'invalid-secret-name');
  assert(!delegated || changes.length === 1 && typeof delegated === 'function' && changes[0].value === undefined, 'invalid-delegated-secret');
  assert(changes.every(change => plain ? change.plain && !change.write : (change.value !== undefined || Boolean(change.write)) === present), 'mixed-secret-change');
  for (const {binding, value, publicDefault} of changes) {
    assert(delegated || value === undefined || typeof value === 'string' && value.trim(), `missing-secret-${binding}`);
    if (binding === importDoor) {
      if (present) importDoorValue(value);
      if (publicDefault !== undefined) importDoorValue(publicDefault);
    }
  }
  return withStateLock(statePath, async () => {
    const state = await readOwnerState(statePath, target);
    assert(state.receipt && !state.pendingUpload, 'missing-owner-receipt');
    assert(!state.versionUpdate, 'Finish the interrupted version change before changing this installation.');
    // Recovery may activate a previously uploaded copy. Check a new pairing request before that write too.
    if (pairing && state.pendingSecret) await pairing.check(api, state, await activeWorker(api, target.worker));
    // A copy uploaded but never deployed is that earlier change: finish it first.
    const deployCopy = version => deploySecretCopy(api, target.worker, version);
    if (await settlePendingSecret(api, target.worker, state, {preflight:true, expectedProvider, deployCopy, notice})) await writeOwnerState(statePath, state);
    // Recovery can publish a new version. Check the serving deployment again before changing secrets.
    let live = await activeWorker(api, target.worker);
    if (!live) throw refuse('owned-resource-missing', 'worker', target.worker);
    if (expectedProvider && !sameDeployment(live, expectedProvider)) throw refuse('owned-resource-replaced', 'worker', target.worker);
    if (pairing?.adopt && !state.pendingSecret && !sameDeployment(live, state.receipt.provider)) {
      live = await pairing.adopt(api, target.worker, state);
      await writeOwnerState(statePath, state);
    }
    if (!sameDeployment(live, state.receipt.provider)) throw refuse('owned-resource-replaced', 'worker', target.worker);
    if (state.pendingSecret) throw unsettledSecret(state);
    const ends = await pairing?.check(api, state, live);
    // The key an installing agent signs with is the Business's that granted it (installer-key.mjs), so it goes with that
    // Business, as --unpair takes it off too. The next full deploy the new Business grants makes its own.
    if (pairing?.endsInstallerKey(state.installerKey, live)) {
      changes = [...changes, {binding:installerKeys, plain:true}];
      bindings = changes.map(change => change.binding);
    }
    const proof = pairing && !pairing.keepsProof && proofChange(pairing.proof, live);
    const locks = Boolean(pairing?.locks);
    if (proof || locks) { changes = [...changes, ...(proof ? [proof] : []), ...(locks ? [{binding:BUSINESS_ACCESS, value:pairing.locks}] : [])]; bindings = changes.map(change => change.binding); }
    const setsProof = proof?.value !== undefined;
    if (automaticMail && state.mailOff) throw new Error('explicit-mail-off');
    const path = `/workers/scripts/${target.worker}/secrets`;
    const names = secretNames(await api.request(path));
    assert(names, 'invalid-secret-list');
    // Public settings the live version and its record already hold need no new version.
    const held = plain && (!setsProof || provenHeld(proof.value, live, state)) && changes.every(({binding,value}) => setsProof && binding === pairingProof || locks && binding === BUSINESS_ACCESS && names.includes(binding) || (value === undefined ? !live.version.resources.bindings.some(row => row.name === binding)
      : live.version.resources.bindings.some(row => row.name === binding && row.type === 'plain_text' && row.text === value))
      && (!state.receipt.config || state.receipt.config.vars?.[binding] === value));
    // Removing secrets the Worker does not hold changes nothing; the rest of a removal still runs.
    const writes = held ? [] : present ? changes : changes.filter(change => names.includes(change.binding));
    const door = changes.find(change => change.binding === importDoor);
    const currentDoor = door && readImportDoor(live.version.resources.bindings);
    const existed = writes.some(change => names.includes(change.binding)), changed = writes.length > 0, copy = !held && (plain || writes.length > 1 || writes.some(change => change.publicDefault !== undefined) || present && ['on','off'].includes(currentDoor));
    if (copy) assert(keepsMailGrant(live.version, state.receipt), 'secret-copy-settings-changed');
    const providerChange = writes.find(change => change.binding === 'MAIL_PROVIDER' && change.value !== undefined);
    let renewing = renewFirstClaim && present && !delegated && bindings.length === 1 && bindings[0] === state.receipt.firstClaim?.tokenField;
    // A proof already left behind cannot be renewed: stop before the token is written. Only an
    // owner the auth D1 already holds needs none, because bootstrap can then only keep that owner.
    if (renewing && strandedFirstClaim(state)) {
      if (!await claimedOwnerEmail(api, state, live)) throw unverifiedFirstClaim();
      renewing = false;
    }
    if (!held) state.pendingSecret = {...(providerChange ? {mailOff:providerChange.value.trim() === 'none'} : {}), bindings, present, versionId:state.receipt.provider.versionId, names:names.filter(name => !bindings.includes(name)).sort(), ...(copy ? {copy:randomBytes(16).toString('hex')} : {}),
      ...(setsProof ? {ownerProof:proofMark(proof.value)} : {}), ...(locks ? {locks} : {}),
      ...(plain ? {vars:Object.fromEntries(changes.filter(change => change.plain && change.value !== undefined).map(change => [change.binding, change.value]))} : {})};
    // Kept until the move is finished: a pairing the tool never answered leaves nothing else to know it by.
    if (ends?.length) state.endingPairings = ends;
    if (door && !held) state.pendingSecret.importDoor = plain ? door.value : present ? 'secret_text' : names.includes(importDoor) ? door.publicDefault ?? 'absent' : currentDoor;
    if (renewing) state.pendingSecret.renewFirstClaim = true;
    await writeOwnerState(statePath, state);
    let failure, unchanged = false, confirming = false, uploaded = false, verified = false, copyWindow;
    const put = () => delegated ? delegated() : api.request(path, {method:'PUT', body:{name:writes[0].binding, text:writes[0].value, type:'secret_text'}});
    try {
      if (copy) {
        const version = await uploadSecretCopy(api, target.worker, live, {changes:writes, marker:state.pendingSecret.copy, putBack:servesPutBack(state.receipt)});
        uploaded = true;
        copyWindow = readinessWindow({totalMs:windowMs, clock, sleep, signal}).begin();
        await verifySecretCopy(api, target.worker, version, live, writes, copyWindow);
        verified = true;
        await deploySecretCopy(api, target.worker, version);
      }
      else if (present && changed) await put();
      else if (changed) await api.request(`${path}/${writes[0].binding}`, {method:'DELETE'});
    } catch (error) {
      // A refused upload changed nothing, and neither did a copy that does not run what the
      // live version runs: it is never deployed. A copy uploaded but refused deployment stays
      // pending: the same command deploys it next time, as this change and no other.
      if (error.message === 'secret-copy-settings-changed' || !uploaded && (definiteProviderRefusal(error) || error.definiteRefusal === true)) { delete state.pendingSecret; await writeOwnerState(statePath, state); throw error; }
      if (uploaded && !verified) throw error;
      if (definiteProviderRefusal(error)) { await writeOwnerState(statePath, state); throw error; }
      signal?.throwIfAborted();
      failure = error;
    }
    try {
      if (!changed) { if (!held) recordSecretChange(state, live, state.pendingSecret); }
      else for (const start = clock(); ; await pause(2000,signal,sleep)) {
        try {
          if (await settlePendingSecret(api, target.worker, state, {
            notice,
            // Only this run's answered PUT vouches for the version that follows it.
            acknowledged: !failure,
            observe: current => { unchanged = sameDeployment(current, state.receipt.provider); },
            // A copy whose upload or deployment answer was lost is deployed here once it is found.
            ...(copy ? {deployCopy} : {}),
            // A renewal that was not answered is refused below: it is not written a second time.
            ...(failure && present && existed && !copy && !delegated && !renewing ? {confirm: async current => {
              confirming = true;
              state.pendingSecret.repeatVersionId = current.versionId;
              await writeOwnerState(statePath, state);
              await put();
              confirming = false;
            }} : {})
          })) break;
        }
        catch (error) {
          signal?.throwIfAborted();
          unchanged = false;
          // Another ambiguous PUT cannot prove a rotation by presence either.
          // Keep both starting versions for recovery; do not report it done.
          if (confirming) throw error;
          if (error.message !== 'provider-transport-failed' && !(error.status >= 500 && error.status < 600)) throw error;
        }
        if ((copyWindow ? copyWindow.remaining() : windowMs - (clock() - start)) < 2000) throw failure ?? unsettledSecret(state);
      }
    } catch (error) {
      if (unchanged && failure) delete state.pendingSecret;
      await writeOwnerState(statePath, state);
      throw failure ?? error;
    }
    const result = {worker:target.worker, bindings, present, versionId:state.receipt.provider.versionId};
    // Settlement is durable before readiness: a failed hosted check must never
    // erase the applied mutation or cause the next command to reject our version.
    state.receipt.health = {ok:false,versionId:result.versionId};
    await writeOwnerState(statePath, state);
    // The token changed but the proof could not follow it: the caller must not claim with it.
    if (renewing && strandedFirstClaim(state)) throw unverifiedFirstClaim();
    let after;
    try {
      if (state.receipt.origin) await waitHealth({
        origin:state.receipt.origin, receipt:state.receipt, versionId:result.versionId, request:fetch,
        timeoutMs:healthOptions.timeoutMs,
        clock:healthOptions.now, sleep:healthOptions.sleep, signal, ...healthOptions.readiness,
      });
      after = await activeWorker(api, target.worker);
      assert(after && sameDeployment(after, state.receipt.provider), 'deployment-changed-during-health');
      // Response prefixes belong only in the caller's redacted diagnostic, never
      // in the ownership record: an unhealthy app may accidentally echo a secret.
      state.receipt.health = {ok:true,versionId:result.versionId};
      await writeOwnerState(statePath, state);
      // A hook may have retired its token before returning. Only a settled,
      // healthy change from this invocation can advance the upload proof.
      if (!held) observedReadiness(state.receipt.origin)?.propagation.confirmSecretChange(live, state.receipt, changes, present);
    } catch (error) {
      error.secretChange = result;
      throw error;
    }
    if (!pairing) return result;
    const finished = await pairing.finish(api, state, after);
    await writeOwnerState(statePath, state);
    return {...result, unchanged:held, ...finished};
  });
}
