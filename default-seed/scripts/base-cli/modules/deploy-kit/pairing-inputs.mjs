import { AsyncLocalStorage } from 'node:async_hooks';

export const pairedBindings = Object.freeze([
  'RER_OWNER_CLAIM_ISSUER',
  'RER_OWNER_CLAIM_INSTALLATION_ID',
  'RER_OWNER_CLAIM_APP_ORIGIN',
  'RER_OWNER_CLAIM_PUBLIC_KEYS',
  'RER_BUSINESS_TRUST',
]);

// The import door is an on/off switch, not trust: its value is shown, never masked.
export const importDoor = 'RER_IMPORT_DOOR';
export const ownerPairingSettings = Object.freeze([...pairedBindings, importDoor]);
// The CLI may call a seed adapter using the exported reference copy.
const pairingInputContext = Symbol.for('runeditrun.deploy.pairing-input-context');
const savedImportDoor = globalThis[pairingInputContext] ??= new AsyncLocalStorage();
export const importDoorSource = Symbol.for('runeditrun.deploy.import-door-source');
export const withSavedImportDoor = (suppliedBySavedSettings, run) => savedImportDoor.run(suppliedBySavedSettings, run);

export function importDoorValue(value) {
  if (value !== 'on' && value !== 'off') throw Object.assign(new Error(`${importDoor} must be on or off.`), {code:'invalid-import-door-value'});
  return value;
}

export function validateImportDoorDefaults(secrets, vars = {}) {
  const declarations = secrets.filter(entry => entry?.binding === importDoor);
  if (declarations.length > 1) throw Object.assign(new Error(`${importDoor} may be declared only once in secrets.`), {code:'duplicate-import-door-binding'});
  const [door] = declarations;
  if (door?.optional === true && door.default !== undefined) throw Object.assign(new Error(`${importDoor} cannot declare a secret default when optional.`), {code:'invalid-import-door-value'});
  for (const value of [door?.default, door?.publicDefault]) if (value !== undefined) importDoorValue(value);
  if (!Object.hasOwn(vars, importDoor)) return;
  importDoorValue(vars[importDoor]);
  if (door && door.optional !== true) throw Object.assign(new Error(`${importDoor} cannot be a public variable and a required secret.`), {code:'duplicate-import-door-binding'});
}

export function ownerPairingInputs(env, secrets) {
  const vars = pairingInputs(env);
  const alias = secrets.find(({binding,environment}) => binding === importDoor && environment !== importDoor)?.environment;
  const savedDoor = savedImportDoor.getStore() === true;
  if (Object.hasOwn(vars, importDoor)) {
    importDoorValue(vars[importDoor]);
    if (!savedDoor) return {vars, doorSource:'explicit'};
  }
  if (alias && configured(env, alias)) return {vars:{...vars,[importDoor]:importDoorValue(env[alias])}, doorSource:'explicit'};
  return {vars, doorSource:'default'};
}

const configured = (settings, name) => typeof settings?.[name] === 'string' && Boolean(settings[name].trim());
const hasPairingTrust = settings => pairedBindings.some(name => configured(settings, name));

// Pairing settings are optional Worker variables. Keep the trust's text out of deploy output.
export function pairingInputs(env) {
  return Object.fromEntries(ownerPairingSettings.filter(name => configured(env, name))
    .map(name => [name, env[name]]));
}

// What the environment's saved pairing adds to the supplied settings. The trust is one unit: a supplied trust
// setting replaces the whole saved trust, so a Business paired before never stays trusted beside a new one.
// `blank` names supplied-but-empty settings that would otherwise hide a saved value.
export function savedPairing(supplied, saved) {
  const given = pairingInputs(supplied), kept = pairingInputs(saved);
  const trustGiven = hasPairingTrust(given);
  const fill = Object.fromEntries(Object.entries(kept).filter(([name]) => !Object.hasOwn(given, name) && (name === importDoor || !trustGiven)));
  return { fill, blank: Object.keys(fill).filter(name => typeof supplied[name] === 'string') };
}

// Older declarations bound these names as Worker secrets. A replacement
// pairing must retire names the plan omits, including trust held only remotely.
export function omittedPairingBindings(vars, held) {
  return hasPairingTrust(vars)
    ? held.filter(name => pairedBindings.includes(name) && !Object.hasOwn(vars, name))
    : [];
}
