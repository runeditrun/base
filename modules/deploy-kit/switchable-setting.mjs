import { importDoor } from './pairing-inputs.mjs';
import { secretNames } from './owner-secret-names.mjs';
import { assert, hash } from './validation.mjs';

// A switchable public setting (its name in publicSettings, its default in vars, an optional secret; MAIL_PROVIDER for
// every mail seed, mail-inputs.mjs) is a plain variable until the owner sets it, then the owner's secret, and its public
// default again once removed. The import door has its own record (import-door-receipt.mjs).

/** A deploy with mail off (an explicit or retained MAIL_PROVIDER=none) binds the plain `none` in place of the setting. */
export function mailOffDeclaration(declaration) {
  return {...declaration, vars:{...declaration.vars, MAIL_PROVIDER:'none'},
    secrets:declaration.secrets.filter(item => item.binding !== 'MAIL_PROVIDER'),
    ...(declaration.publicSettings === undefined ? {} : {publicSettings:declaration.publicSettings.filter(name => name !== 'MAIL_PROVIDER')})};
}

/** Whether the Worker holds MAIL_PROVIDER as a secret: one the owner set (`--set-secret`) or an earlier deploy sent.
 * A plain deploy keeps the mail secrets a Worker holds, so mail off then plans the declared setting, which keeps it. */
export async function holdsProviderSecret(api, worker) {
  let rows;
  try { rows = await api.request(`/workers/scripts/${worker}/secrets`); }
  catch (error) { if (error.status === 404) return false; throw error; }
  const names = secretNames(rows);
  assert(names, 'invalid-secret-list');
  return names.includes('MAIL_PROVIDER');
}

/** A settled secret change of a name the receipt binds as a plain variable (MAIL_PROVIDER=none after a deploy with
 * mail off): the Worker now binds the owner's secret, or the setting's public default after a removal, so the receipt
 * stops expecting the variable and health and the next deploy's readback check what the change bound. */
export function recordSwitchedSettings(receipt, bindings, present) {
  const switched = bindings.filter(name => name !== importDoor && Object.hasOwn(receipt.config.vars, name));
  if (!switched.length) return;
  for (const name of switched) delete receipt.config.vars[name];
  if (present) receipt.secrets = [...new Set([...(receipt.secrets ?? []), ...switched])];
  receipt.configSha256 = hash(receipt.config);
}
