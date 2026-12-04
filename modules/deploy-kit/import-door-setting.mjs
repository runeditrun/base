import { refuse } from '../../cli/errors.mjs';
import { sameDeployment } from './owner.mjs';
import { importDoor, importDoorSource, importDoorValue, ownerPairingSettings } from './pairing-inputs.mjs';
import { assert, uuid, validatePlan } from './validation.mjs';

const doorFrom = bindings => bindings?.find(({name}) => name === importDoor);
const closedDoor = {type:'plain_text',text:'off'};

function installedDoor(existing, receipt, live) {
  const version = doorFrom(existing?.version.resources?.bindings);
  const matched = existing && receipt?.provider && sameDeployment(existing,receipt.provider) ? receipt : undefined;
  const recorded = matched?.config?.vars?.[importDoor];
  const receiptDoor = recorded !== undefined ? {type:'plain_text',text:recorded} :
    matched?.importDoor === 'secret_text' ? {type:'secret_text'} : undefined;
  const evidence = [live, version, receiptDoor];
  const values = evidence.filter(Boolean).map(row => row.type === 'plain_text' ? importDoorValue(row.text) : row.type);
  if (new Set(values).size > 1) throw refuse('Conflicting RER_IMPORT_DOOR evidence. Explicitly set RER_IMPORT_DOOR to on or off before deploying.');
  return live ?? version ?? receiptDoor;
}

async function interruptedDoor(api, plan, existing, pending, receipt) {
  const versionId = receipt?.provider?.versionId ?? pending?.previous?.versionId;
  if (!pending || !versionId || !existing || existing.versionId === versionId) return;
  if (existing.versionId !== pending.provider?.versionId && existing.versionId !== pending.previous?.versionId) return;
  assert(uuid(versionId),'invalid-prior-worker-version');
  const previous = await api.request(`/workers/scripts/${plan.worker}/versions/${versionId}`);
  assert(previous.id === versionId && Array.isArray(previous.resources?.bindings),'invalid-prior-worker-bindings');
  // A confirmed prior version can have an incomplete binding list. Respect its recorded disable.
  if (receipt?.provider?.versionId === versionId && receipt.config?.vars?.[importDoor] === 'off') return closedDoor;
  const prior = doorFrom(previous.resources.bindings);
  if (prior) return prior;
  // An interrupted deployment of an unpaired Worker has no import switch to
  // repair. Keep its fingerprint when both identities, the plan and the receipt
  // have no import switch or pairing trust. Any sign of pairing stays fail-closed.
  if (receipt?.provider?.versionId === versionId && receipt.config?.vars && Array.isArray(receipt.secrets)) {
    const observed = [...previous.resources.bindings, ...existing.settings.bindings, ...existing.version.resources.bindings];
    const names = [...Object.keys(receipt.config.vars), ...receipt.secrets, ...Object.keys(plan.vars),
      ...plan.secrets.map(row => row.binding), ...observed.map(row => row.name)];
    if (!names.some(name => ownerPairingSettings.includes(name))) return;
  }
  return closedDoor;
}

/** The plain switch an upload's own metadata writes, saved beside its fingerprint
 * before the PUT. `null`: the upload writes no plain switch. */
export function uploadedDoor(metadata) {
  const row = doorFrom(metadata.bindings);
  return row?.type === 'plain_text' && ['on','off'].includes(row.text) ? row.text : null;
}

const plainOn = row => row?.type === 'plain_text' && row.text === 'on';
export const unconfirmedImportDoor = () => refuse('The interrupted deployment\'s RER_IMPORT_DOOR cannot be read with certainty from the saved upload and its provider bindings. Nothing was uploaded. Explicitly set RER_IMPORT_DOOR to on or off before deploying.');

/** A direct switch input wins. Saved inputs initialize an empty Worker.
 * An existing switch is independent of replacement of the signing trust.
 * An interrupted upload without a saved switch needs a further check once secret defaults resolve. */
export async function retainImportDoor(api, plan, existing, pending, receipt) {
  const vars = {...plan.vars};
  if (Object.hasOwn(vars,importDoor) && plan[importDoorSource] !== 'default') return {plan};
  const live = doorFrom(existing?.settings.bindings);
  // A successful disable may reach the Worker before its receipt is written.
  let held, interrupted = false;
  // The interrupted upload's own off stands whatever a later read shows or omits.
  if (pending?.importDoor === 'off') held = closedDoor;
  else if (pending && (!receipt || existing?.versionId !== receipt.provider?.versionId)) {
    interrupted = true;
    const serving = doorFrom(existing?.version.resources?.bindings);
    held = [live, serving].find(row => row?.type === 'plain_text' && row.text === 'off')
      ?? await interruptedDoor(api, plan, existing, pending, receipt);
  }
  const scopedReceipt = receipt?.accountId === api.accountId && receipt?.worker === plan.worker ? receipt : undefined;
  held ??= installedDoor(existing, scopedReceipt, live);
  const checkPending = interrupted && pending.importDoor !== 'on';
  if (held?.type === 'secret_text' && held === live) {
    if (!Object.hasOwn(vars,importDoor)) return {plan,checkPending,retainSecret:true};
    delete vars[importDoor];
    return {plan:validatePlan({...plan,vars}),checkPending,retainSecret:true};
  }
  if (!held) return {plan,checkPending};
  // A prior version can recover a plain value. Its opaque secret cannot be
  // read after loss, so keep the door closed until the owner sets it again.
  if (held.type === 'secret_text') vars[importDoor] = 'off';
  else if (held.type === 'plain_text') vars[importDoor] = importDoorValue(held.text);
  else throw new Error('invalid-prior-import-door-binding');
  return {plan:validatePlan({...plan,vars,secrets:plan.secrets.filter(({binding}) => binding !== importDoor)}),checkPending};
}

/** A switchable declaration's unset public default is written as a plain switch. Plan it as the
 * variable it is, so the fingerprint, the expected bindings, the receipt and health all hold
 * it, and both Worker settings and the serving version must read it back. */
export function planResolvedDoor(plan, secrets) {
  const row = secrets.bindings.find(({name,type}) => name === importDoor && type === 'plain_text');
  if (!row) return {plan,secrets};
  return {plan:validatePlan({...plan,vars:{...plan.vars,[importDoor]:importDoorValue(row.text)},secrets:plan.secrets.filter(({binding}) => binding !== importDoor)}),
    secrets:{...secrets,bindings:secrets.bindings.filter(item => item !== row)}};
}

// Only the final plan knows whether an optional declaration supplied an open default.
export function confirmPendingDoor({plan,secrets}, existing, pending, receipt) {
  const binding = doorFrom(secrets.bindings);
  // The reference app closes Business imports only on a literal off.
  // A missing switch can open it just as a declared on can.
  const intent = plan.vars[importDoor] ?? binding?.text ?? (secrets.names.includes(importDoor) ? 'inherit' : undefined);
  if (intent === 'off') return false;
  if (!intent) {
    if (pending.importDoor === null) return false; // This upload recorded no plain switch.
    if (!receipt) throw unconfirmedImportDoor();
    // An older, unpaired upgrade may finish only its own authenticated upload.
    return true;
  }
  if (![existing?.settings.bindings, existing?.version.resources.bindings].every(rows => plainOn(doorFrom(rows)))) throw unconfirmedImportDoor();
  return true;
}

export function importDoorMatches(plan, existing) {
  if (!Object.hasOwn(plan.vars ?? {},importDoor)) return true;
  const live = doorFrom(existing?.settings.bindings);
  const version = doorFrom(existing?.version.resources?.bindings);
  return [live, version].every(row => row?.type === 'plain_text' && row.text === plan.vars[importDoor]);
}
