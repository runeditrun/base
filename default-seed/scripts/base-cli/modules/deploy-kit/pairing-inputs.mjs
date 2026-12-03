export const pairedBindings = Object.freeze([
  'RER_OWNER_CLAIM_ISSUER',
  'RER_OWNER_CLAIM_INSTALLATION_ID',
  'RER_OWNER_CLAIM_APP_ORIGIN',
  'RER_OWNER_CLAIM_PUBLIC_KEYS',
  'RER_BUSINESS_TRUST',
]);

export const ownerPairingSettings = Object.freeze([...pairedBindings, 'RER_IMPORT_DOOR']);

// Pairing settings are optional Worker variables. Keep their text out of deploy output.
export function pairingInputs(env) {
  return Object.fromEntries(ownerPairingSettings.filter(name => typeof env[name] === 'string' && env[name].trim())
    .map(name => [name, env[name]]));
}
