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

// Pairing settings are optional Worker variables. Keep the trust's text out of deploy output.
export function pairingInputs(env) {
  return Object.fromEntries(ownerPairingSettings.filter(name => typeof env[name] === 'string' && env[name].trim())
    .map(name => [name, env[name]]));
}

// What the environment's saved pairing adds to the supplied settings. The trust is one unit: a supplied trust
// setting replaces the whole saved trust, so a Business paired before never stays trusted beside a new one.
// `blank` names supplied-but-empty settings that would otherwise hide a saved value.
export function savedPairing(supplied, saved) {
  const given = pairingInputs(supplied), kept = pairingInputs(saved);
  const trustGiven = pairedBindings.some(name => Object.hasOwn(given, name));
  const fill = Object.fromEntries(Object.entries(kept).filter(([name]) => !Object.hasOwn(given, name) && (name === importDoor || !trustGiven)));
  return { fill, blank: Object.keys(fill).filter(name => typeof supplied[name] === 'string') };
}
