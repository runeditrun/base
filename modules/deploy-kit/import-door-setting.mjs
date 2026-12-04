import { refuse } from '../../cli/errors.mjs';
import { sameDeployment } from './owner.mjs';
import { importDoor, importDoorSource, importDoorValue, ownerPairingSettings } from './pairing-inputs.mjs';
import { assert, uuid, validatePlan } from './validation.mjs';

const doorFrom = bindings => bindings?.find(({name}) => name === importDoor);
const closedDoor = {type:'plain_text',text:'off'};

function installedDoor(existing, receipt, live) {
  const version = doorFrom(existing?.version.resources?.bindings);
  const recorded = existing && receipt?.provider && sameDeployment(existing,receipt.provider)
    ? receipt.config?.vars?.[importDoor] : undefined;
  const receiptDoor = recorded === undefined ? undefined : {type:'plain_text',text:recorded};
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

/** A direct switch input wins. Saved inputs initialize an empty Worker.
 * An existing switch is independent of replacement of the signing trust. */
export async function retainImportDoor(api, plan, existing, pending, receipt) {
  const vars = {...plan.vars};
  if (Object.hasOwn(vars,importDoor) && plan[importDoorSource] !== 'default') return plan;
  const live = doorFrom(existing?.settings.bindings);
  // A successful disable may reach the Worker before its receipt is written.
  let held, unseen = false;
  // The interrupted upload's own off stands whatever a later read shows or omits.
  if (pending?.importDoor === 'off') held = closedDoor;
  else if (pending && existing?.versionId !== receipt?.provider?.versionId) {
    const serving = doorFrom(existing?.version.resources?.bindings);
    held = [live, serving].find(row => row?.type === 'plain_text' && row.text === 'off')
      ?? await interruptedDoor(api, plan, existing, pending, receipt);
    unseen = !live && !serving;
  }
  const scopedReceipt = receipt?.accountId === api.accountId && receipt?.worker === plan.worker ? receipt : undefined;
  held ??= installedDoor(existing, scopedReceipt, live);
  // Neither current read shows the switch of an interrupted upload. An older
  // version's on, or a saved default, cannot answer for it: only the upload's own
  // recorded on may be kept. Refuse here, before any provider write.
  const open = held ? held.type === 'plain_text' && held.text === 'on' : vars[importDoor] === 'on';
  if (unseen && open && pending.importDoor !== 'on') throw refuse('The interrupted deployment\'s RER_IMPORT_DOOR cannot be read from the Worker, and its record does not hold the switch. Explicitly set RER_IMPORT_DOOR to on or off before deploying.');
  if (held?.type === 'secret_text' && held === live) {
    if (!Object.hasOwn(vars,importDoor)) return plan;
    delete vars[importDoor];
    return validatePlan({...plan,vars});
  }
  if (!held) return plan;
  // A prior version can recover a plain value. Its opaque secret cannot be
  // read after loss, so keep the door closed until the owner sets it again.
  if (held.type === 'secret_text') vars[importDoor] = 'off';
  else if (held.type === 'plain_text') vars[importDoor] = importDoorValue(held.text);
  else throw new Error('invalid-prior-import-door-binding');
  return validatePlan({...plan,vars,secrets:plan.secrets.filter(({binding}) => binding !== importDoor)});
}

export function importDoorMatches(plan, existing) {
  if (!Object.hasOwn(plan.vars ?? {},importDoor)) return true;
  const live = doorFrom(existing?.settings.bindings);
  const version = doorFrom(existing?.version.resources?.bindings);
  return [live, version].every(row => row?.type === 'plain_text' && row.text === plan.vars[importDoor]);
}
