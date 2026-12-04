import { importDoor, importDoorSource } from './pairing-inputs.mjs';
import { assert, uuid, validatePlan } from './validation.mjs';

const doorFrom = bindings => bindings?.find(({name}) => name === importDoor);

async function interruptedDoor(api, worker, existing, pending, receipt) {
  const versionId = receipt?.provider?.versionId ?? pending?.previous?.versionId;
  if (!pending || !versionId || !existing || existing.versionId === versionId) return;
  if (existing.versionId !== pending.provider?.versionId && existing.versionId !== pending.previous?.versionId) return;
  assert(uuid(versionId),'invalid-prior-worker-version');
  const previous = await api.request(`/workers/scripts/${worker}/versions/${versionId}`);
  assert(previous.id === versionId && Array.isArray(previous.resources?.bindings),'invalid-prior-worker-bindings');
  return doorFrom(previous.resources.bindings);
}

/** A direct switch input wins. Saved inputs initialize an empty Worker.
 * An existing switch is independent of replacement of the signing trust. */
export async function retainImportDoor(api, plan, existing, pending, receipt) {
  const vars = {...plan.vars};
  if (Object.hasOwn(vars,importDoor) && plan[importDoorSource] !== 'default') return plan;
  const live = doorFrom(existing?.settings.bindings);
  const held = await interruptedDoor(api, plan.worker, existing, pending, receipt) ?? live;
  if (held?.type === 'secret_text' && live?.type === 'secret_text') {
    if (!Object.hasOwn(vars,importDoor)) return plan;
    delete vars[importDoor];
    return validatePlan({...plan,vars});
  }
  if (!held) return plan;
  // A prior version can recover a plain value. Its opaque secret cannot be
  // read after loss, so keep the door closed until the owner sets it again.
  if (held.type === 'secret_text') vars[importDoor] = 'off';
  else if (held.type === 'plain_text' && typeof held.text === 'string') vars[importDoor] = held.text;
  else throw new Error('invalid-prior-import-door-binding');
  return validatePlan({...plan,vars,secrets:plan.secrets.filter(({binding}) => binding !== importDoor)});
}

export function importDoorMatches(plan, existing) {
  if (!Object.hasOwn(plan.vars ?? {},importDoor)) return true;
  const live = doorFrom(existing?.settings.bindings);
  return live?.type === 'plain_text' && live.text === plan.vars[importDoor];
}
