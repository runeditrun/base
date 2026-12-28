import { assert, bindingNames, identifier, validCompatibilityDate, validateSecretFields, validateVariables } from './validation.mjs';
import { importDoor, ownerPairingSettings } from './pairing-inputs.mjs';
import { deployProductDirectory } from '../../cli/deploy-product.mjs';
import { deployGuide } from '../../cli/deploy-needs.mjs';
import { ingressBindings } from './container-config.mjs';
import { turnstileNeed } from './turnstile-need.mjs';
import { validatePublicWorker } from './public-worker.mjs';
import { validateOwnerMigrations } from './owner-ledgers.mjs';

import { installationSeals } from '../dependencies/installation-seals/declaration.mjs';

const entryKeys = {
  d1: ['binding','ownerMigrations'], r2: ['binding','locationHint','optional'], kv: ['binding'],
  queues: ['binding','consumer','deadLetterQueue'],
  durableObjects: ['binding','className','storage'],
  secrets: ['binding','environment','verifyStandIn','optional','default'],
  services: ['binding','project','entrypoint','allowedHosts','grant'],
};
const declarationKeys = [
  'version','project','compatibilityDate','compatibilityFlags',...Object.keys(entryKeys),'crons','vars',
  'originVar','publicOriginSetting','publicSettings','workersDev','platforms','container','deployGuide',
  'productDirectory','turnstile','send_email','installationSeals','installerJob','publicWorker',
];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const settingName = name => typeof name === 'string' && /^[A-Z][A-Z0-9_]*$/.test(name);

/** Where a declaration deploys: platforms when it lists them, else Workers alone. */
export function ownerPlatforms({platforms = ['workers']}) {
  assert(Array.isArray(platforms) && platforms.length > 0 && new Set(platforms).size === platforms.length
    && platforms.every(item => ['workers','container'].includes(item)), 'invalid-platforms');
  return platforms;
}

function validateContainer(config) {
  assert(record(config) && Object.keys(config).every(key => ['engine','cacheContract','runner','hostVariables','ingress'].includes(key))
    && (config.engine === undefined || ['node','workerd'].includes(config.engine)), 'invalid-container');
  if (config.ingress !== undefined) ingressBindings(config.ingress);
  assert(config.hostVariables === undefined || Array.isArray(config.hostVariables) && config.hostVariables.every(settingName), 'invalid-container-host-variables');
  assert(config.cacheContract === undefined || config.cacheContract === 'lamp-retained-v1', 'invalid-container-cache');
  if (config.runner !== undefined) {
    const runner = config.runner;
    const relative = path => typeof path === 'string' && path.split('/').every(part => part && !['.','..'].includes(part));
    assert(record(runner) && Object.keys(runner).every(key => ['entry','files'].includes(key))
      && relative(runner.entry) && Array.isArray(runner.files) && runner.files.length > 0 && runner.files.every(relative), 'invalid-container-runner');
  }
}

// Check the fields as written, including entries later replaced by public
// defaults, domain mail, installed pairing settings or retired secrets.
export function validateOwnerFields(declaration) {
  if (declaration?.installationSeals !== undefined) {
    const stores = installationSeals(declaration.installationSeals);
    assert(!stores.length || (declaration.d1?.some(item => item.binding === 'DB') &&
      declaration.secrets?.some(item => item.binding === 'INSTALLATION_KEY' && !item.optional) &&
      declaration.secrets?.some(item => item.binding === 'INSTALLATION_KEY_PREVIOUS' && item.optional === true)), 'installation-seals-require-db-and-keys');
  }
  assert(record(declaration) && declaration.version === 1 && Object.keys(declaration).every(key => declarationKeys.includes(key)), 'invalid-owner-declaration');
  assert(validCompatibilityDate(declaration.compatibilityDate), 'invalid-owner-declaration');
  return validateFields(declaration);
}

// A custom hook can check its own build offline using just its input bindings.
// A versioned document always declares an owner deployment, even for that hook.
export function validateHookPreflightFields(declaration) {
  if (!record(declaration) || Object.hasOwn(declaration, 'version')) return validateOwnerFields(declaration);
  const keys = ['project', 'vars', 'publicSettings', 'secrets', 'd1', '$comment', 'compatibilityDate'];
  assert(Object.keys(declaration).every(key => keys.includes(key))
    && (declaration.$comment === undefined || typeof declaration.$comment === 'string')
    && (declaration.compatibilityDate === undefined || validCompatibilityDate(declaration.compatibilityDate)), 'invalid-owner-declaration');
  return validateFields(declaration);
}

function validateFields(declaration) {
  const {compatibilityFlags, publicSettings, vars, crons, workersDev} = declaration;
  assert(compatibilityFlags === undefined || Array.isArray(compatibilityFlags) && compatibilityFlags.every(flag => typeof flag === 'string'), 'invalid-owner-declaration');
  assert(publicSettings === undefined || Array.isArray(publicSettings) && new Set(publicSettings).size === publicSettings.length && publicSettings.every(settingName), 'invalid-public-settings');
  assert(workersDev === undefined || workersDev === false, 'invalid-owner-declaration');
  assert(crons === undefined || Array.isArray(crons), 'invalid-owner-declaration');
  assert(vars === undefined || record(vars), 'invalid-owner-declaration');
  for (const [kind, keys] of Object.entries(entryKeys)) {
    const list = declaration[kind];
    assert(list === undefined || Array.isArray(list) && list.every(item => record(item) && Object.keys(item).every(key => keys.includes(key))), 'invalid-owner-declaration');
  }
  validateOwnerMigrations(declaration.d1);
  const secrets = declaration.secrets ?? [];
  validateSecretFields(secrets, vars);
  for (const {verifyStandIn} of secrets) {
    assert(verifyStandIn === undefined || typeof verifyStandIn === 'string' && verifyStandIn.length > 0 && verifyStandIn.length <= 1024, 'invalid-verify-stand-in');
  }
  deployProductDirectory(declaration);
  deployGuide(declaration);
  ownerPlatforms(declaration);
  turnstileNeed(declaration);
  if (declaration.container !== undefined) validateContainer(declaration.container);
  const names = bindingNames(declaration);
  if (declaration.installerJob !== undefined) {
    assert(typeof declaration.installerJob === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(declaration.installerJob), 'invalid-installer-job');
    const binding = 'RER_AGENT_INSTALLER_KEYS';
    assert(!names.has(binding) && !Object.hasOwn(vars ?? {}, binding) && !publicSettings?.includes(binding) && declaration.originVar !== binding, 'installer-key-binding-reserved');
  }
  validatePublicWorker(declaration, names);
  return names;
}

/** Check the written variables before a public default or owner pairing can replace one. */
export function validateOwnerVariables(declaration, bindings, defaults) {
  const { originVar, vars } = declaration;
  if (originVar !== undefined) {
    assert(identifier(originVar) && originVar !== importDoor && !bindings.has(originVar)
      && !Object.hasOwn(vars ?? {}, originVar), 'invalid-owner-origin-variable');
  }
  for (const name of [...Object.keys(defaults), ...ownerPairingSettings]) {
    if (bindings.get(name) === 'secret') bindings.delete(name);
  }
  validateVariables(vars, bindings);
}
