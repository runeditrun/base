import { rerInvocation, shared } from './shared.mjs';
import { randomBytes } from 'node:crypto';
import { relative, resolve } from 'node:path';
import { invalid, refuse } from './errors.mjs';
import { CloudflareEnvFileError, EnvFilePrivacyError, EnvFileSyntaxError, readDeployEnvFiles, withDeployEnvFilePolicy } from '../modules/deploy-kit/env-file.mjs';
import { loginCredentials, currentLogin } from '../modules/deploy-kit/cloudflare-login.mjs';
import { withCloudflareLogin } from './cloudflare-login.mjs';
import { publicOrigin } from '../modules/deploy-kit/public-origin.mjs';
import { savedPairing, withSavedPairing } from '../modules/deploy-kit/pairing-inputs.mjs';
import { givenProof, proofInput, withPairingProof } from '../modules/deploy-kit/pairing-proof.mjs';
import { localSettingKeys } from './settings.mjs';
import { switchableDefaults, switchableDeclarationHelp } from './deploy-settings.mjs';
import { keptSecrets, rotations, savedSecrets, savedSecretsFile } from './deploy-secrets.mjs';
import { fillOwnerAnswers, postalAddressInputs } from './deploy-owner-answers.mjs';
import { checkAnswerConflict, withheldAnswer } from './deploy-answers.mjs';
import { MAIL_INPUTS } from '../modules/deploy-kit/mail-inputs.mjs';
import { postalAddressLine } from './setup-postal-address.mjs';
import { savedSetupAnswers } from './setup-answers.mjs';

async function readFileSettings(root, options, localOnlyKeys) {
 if (!options.envFile) return {};
 try { return await readDeployEnvFiles(root, options.envFiles ?? [options.envFile], localOnlyKeys); }
 catch (error) {
  if (error instanceof CloudflareEnvFileError) throw Object.assign(refuse(error.message), {pendingReason:error.reason});
  if (error instanceof EnvFileSyntaxError) {
   const reason = `The --env-file did not parse: ${error.message}.`;
   throw Object.assign(invalid(`${reason} Fix that line, then run ${deployAgain(options)} again. Nothing was built or uploaded.`), {pendingReason:reason});
  }
  if (error instanceof EnvFilePrivacyError || /^E[A-Z0-9_]+$/.test(error.code)) {
   const path = resolve(root, error.path ?? options.envFile);
   const issue = error instanceof EnvFilePrivacyError ? error.message
    : error.code === 'ENOENT' ? `no such file at ${JSON.stringify(path)}`
    : `could not read the file (${error.code})`;
   const reason = `The --env-file ${JSON.stringify(relative(root, path) || path)} could not be used: ${issue}.`;
   throw Object.assign(invalid(reason), {pendingReason:reason});
  }
  throw invalid(`The --env-file ${options.envFile} could not be used: ${error.message}.`);
 }
}

// The values a Workers deploy reads for its declared secrets: this process's
// environment, then the --env-file (which wins), then what rer supplies itself:
// the local setup owner's email, and for each secret the setup manifest generates
// the value kept for this environment (deploy-secrets.mjs), else a fresh one
// (`generated`; always fresh for the one-time setup token and --rotate-secret).
// The owner kit sends a value only to a Worker that lacks that secret.
export async function deployEnvironment({ root, options, declaration, setupManifest, adapter, settings, localOnlyKeys = [], answerInput }) {
 const env = { ...process.env }, supplied = [];
 const values = await readFileSettings(root, options, localOnlyKeys);
 Object.assign(env, values);
 Object.assign(env, loginCredentials(env), givenProof());
 await applyPublicAssignments(env, options, declaration, setupManifest);
 if (answerInput) {
  const { answers, email, name, callerEnv, postalAddress } = answerInput;
  const checkExplicit = (key, setting, value, normalize) => {
   checkAnswerConflict(key, value, callerEnv[setting], normalize);
   checkAnswerConflict(key, value, values[setting], normalize);
  };
  if (Object.hasOwn(answers, name)) checkExplicit(name, name, answers[name], value => value.trim());
  const postal = new Set(postalAddress ? postalAddressInputs(declaration, setupManifest)
   .filter(({ binding }) => !Object.hasOwn(answers, binding)).map(({ binding }) => binding) : []);
  const savedPostal = postal.size ? await savedSetupAnswers({ root }, { safeKeys: [...postal] }) : undefined;
  // An answered mail setting reaches the deploy as it does from --env-file, listed in the declaration or not (mail-inputs.mjs).
  const listed = declaration.secrets ?? [], mail = MAIL_INPUTS.filter(name => Object.hasOwn(answers, name) && !listed.some(item => item?.binding === name));
  for (const item of [...listed, ...mail.map(name => ({ binding: name, environment: name }))]) {
   if (typeof item?.environment !== 'string') continue;
   const { binding, environment } = item, fromPostal = postal.has(binding);
   if (!fromPostal && !Object.hasOwn(answers, binding)) continue;
   // Only a manifest-declared postal address may fill the newsletter address binding.
   if (withheldAnswer(environment) && !(fromPostal && environment === 'MAIL_PHYSICAL_ADDRESS'))
    throw invalid(`Answer field ${binding} maps to ${environment}, which rer deploy takes from --env-file only.`);
   const key = fromPostal ? `company.address (${environment})` : binding;
   const value = fromPostal ? postalAddress : answers[binding];
   const normalize = fromPostal ? postalAddressLine : binding === email ? value => value.trim().toLowerCase() : undefined;
   checkExplicit(key, environment, value, normalize);
   checkAnswerConflict(key, value, savedPostal?.[binding], normalize, 'the saved setup address');
   env[environment] = value;
   supplied.push(binding);
  }
 }
 const originSetting = declaration.publicOriginSetting;
 if (originSetting !== undefined && env[originSetting] === undefined && settings) {
  const { readSettings } = await shared('adapter-settings.mjs');
  const value = (await readSettings(root, settings)).values[originSetting];
  if (value !== undefined) env[originSetting] = value;
 }
 try { publicOrigin(declaration, env); }
 catch { throw invalid('Declare publicOriginSetting beside originVar and set it to an HTTPS origin (https://host[:port]), without credentials, path, query or fragment.'); }
 const secrets = Array.isArray(declaration.secrets) ? declaration.secrets : [];
 const absent = item => item && !env[item.environment]?.trim();
 const emailField = localSettingKeys({ setupManifest, adapter }).email;
 const email = secrets.find(item => item?.binding === emailField);
 if (absent(email) && settings) {
  const { readSettings } = await shared('adapter-settings.mjs');
  const owner = (await readSettings(root, settings)).values[emailField];
  if (typeof owner === 'string' && owner.includes('@')) { env[email.environment] = owner; supplied.push(email.binding); }
 }
 // Reuse the company's saved installer and runtime settings for required hosted fields.
 supplied.push(...await fillOwnerAnswers({ root, declaration, setupManifest, settings, env }));
 const kept = keptSecrets(declaration, setupManifest), rotate = setupManifest || declaration.project ? rotations(options, kept, env) : [];
 const saved = kept.some(absent) || kept.some(item => item.binding === 'INSTALLATION_KEY') ? await savedSecrets(root, options.environment ?? 'production') : {};
 if (kept.some(item => item.binding === 'INSTALLATION_KEY')) {
  const installation = kept.find(item => item.binding === 'INSTALLATION_KEY'), previous = secrets.find(item => item.binding === 'INSTALLATION_KEY_PREVIOUS');
  if (previous && env[previous.environment]?.trim()) throw refuse('INSTALLATION_KEY_PREVIOUS is managed by --rotate-secret INSTALLATION_KEY; leave it unset in the environment and --env-file.');
  if (saved.INSTALLATION_KEY && env[installation.environment]?.trim() && env[installation.environment] !== saved.INSTALLATION_KEY) throw refuse('A supplied INSTALLATION_KEY differs from this environment\'s private custody. Use --rotate-secret INSTALLATION_KEY to change it safely.');
  if ((options.setSecret ?? options.unsetSecret ?? '').split(',').some(name => ['INSTALLATION_KEY', 'INSTALLATION_KEY_PREVIOUS'].includes(name))) throw refuse('Installation keys cannot be set or removed manually. Use --rotate-secret INSTALLATION_KEY to publish both keys, reseal dependency keys and retire the previous key safely.');
  if (saved.INSTALLATION_KEY_PREVIOUS && !options.remove) {
   if (saved.INSTALLATION_KEY_REOPEN && options.reopenInstallationKey !== saved.INSTALLATION_KEY_REOPEN) throw refuse(`Installation key reopen is unfinished. Run the same deploy command with --reopen-installation-key ${saved.INSTALLATION_KEY_REOPEN} to resume before another deployment or secret change.`);
   if (!saved.INSTALLATION_KEY_REOPEN && !rotate.includes('INSTALLATION_KEY')) throw refuse('Installation key rotation is unfinished. Run the same deploy command with --rotate-secret INSTALLATION_KEY to resume before another deployment or secret change.');
  }
  if (rotate.includes('INSTALLATION_KEY') && !saved.INSTALLATION_KEY) throw refuse('Installation key rotation requires the current key in the private deployment secrets file. Restore that file from the checkout that deployed this environment; generating a replacement would lose access to dependency keys.');
 }
 const generated = [], reused = [];
 for (const field of setupManifest?.fields ?? []) {
  const item = field.kind === 'secret' && field.generate ? secrets.find(entry => entry?.binding === field.name) : undefined;
  if (!absent(item)) continue;
  const keep = kept.includes(item), resuming = item.binding === 'INSTALLATION_KEY' && saved.INSTALLATION_KEY_PREVIOUS;
  const value = keep && (!rotate.includes(item.binding) || resuming) ? saved[item.binding] : undefined;
  env[item.environment] = value ?? randomBytes(32).toString(field.generate);
  supplied.push(item.binding);
  if (value) reused.push(item.binding); else if (keep) generated.push(item.binding);
 }
 return { env, supplied, generated, reused, rotated: rotate };
}

// Hooks and their child builds read process.env. Install the private file for
// this command only, and restore even keys changed by a failing hook. Output
// redaction follows what the deploy declaration says each value is: declared
// secrets and credentials stay redacted, declared non-secret settings print in
// full, and an undeclared --env-file value stays redacted with a note on how to
// declare it.
// `login: false` for a check that asks Cloudflare nothing.
export function withDeployEnvironment(project, options, out, run, { login = true } = {}) {
 return withDeployEnvFilePolicy(() => runWithDeployEnvironment(project, options, out, run, login));
}

/** A command that reads its own settings (rer signin, rer smoke) runs with the owner's login on this computer. */
export const withOwnerLogin = (project, options, out, run, { needed } = {}) => withDeployEnvFilePolicy(async () =>
 withCloudflareLogin(project, options, out, run, { needed, env: { ...process.env, ...await readFileSettings(project.root, options) } }));

async function runWithDeployEnvironment(project, options, out, run, login) {
 const saved = { ...process.env };
 const file = await readFileSettings(project.root, options);
 // An adapter may select its credential mappings from values in --env-file.
 // Use that selection for redaction as well as for the deployment itself.
 Object.assign(process.env, file);
 const selected = () => runSelectedEnvironment(project, options, out, run, saved, file);
 try { return await (login ? withCloudflareLogin(project, options, out, selected) : selected()); }
 finally {
  for (const key of Object.keys(process.env)) if (!Object.hasOwn(saved, key)) delete process.env[key];
  Object.assign(process.env, saved);
 }
}

async function runSelectedEnvironment(project, options, out, run, saved, file) {
 const env = { ...process.env };
 const { createRedaction } = await shared('redaction.mjs');
 const { declaredSettings, settingKinds, undeclaredNotice } = await import('./deploy-settings.mjs');
 const declared = await declaredSettings(project, options), kinds = await settingKinds(declared);
 let fromSaved = [];
 if (options.unpair) (await import('./deploy-pairing.mjs')).unpairInputs(env);
 // Checked before the saved pairing fills in lines the caller left out.
 else if (!options.remove && !options.business) proofInput(env);
 if (declared.declaration && project.adapter?.deploy?.managesHostedOwner && !options.unpair && !options.business &&
     !options.remove && !options.setSecret && !options.unsetSecret && !options.rotateSecret && !options.reopenInstallationKey) {
  const file = savedSecretsFile(options.environment ?? 'production');
  const { fill, blank } = savedPairing(env, await savedSecrets(project.root, options.environment ?? 'production'));
  if (blank.length) throw refuse(`${blank.join(', ')} ${blank.length > 1 ? 'are' : 'is'} empty in the environment or --env-file, and ${file} keeps this environment's Business pairing. Remove the empty ${blank.length > 1 ? 'settings' : 'setting'} to keep the pairing, or run ${deployAgain(options)} --unpair to take the tool off its business. Nothing was built or uploaded.`);
  Object.assign(env, fill);
  fromSaved = Object.keys(fill);
 }
 await applyPublicAssignments(env, options, declared.declaration ?? {}, declared.setupManifest);
 const redaction = createRedaction();
 // A file input is supplied even when the caller exported the same value.
 const supplied = Object.entries(env).filter(([key, value]) => Object.hasOwn(file, key) || saved[key] !== value);
 redaction.addSecrets([...kinds.privateValues(env), ...supplied.filter(([key, value]) => !kinds.shown(key, value)).map(([, value]) => value)]);
 currentLogin()?.follow(value => redaction.addSecrets([value]));
 const undeclared = declared.declaration ? kinds.undeclared(supplied.map(([key]) => key)) : [];
 if (undeclared.length) {
  const message = undeclaredNotice(undeclared, declared.path);
  if (options.json) out?.event('warning', { code: 'undeclared_env_setting', names: undeclared, message }); else out?.progress(`${message}\n`);
 }
 // Settings only the local tool holds: the hosted one starts without them.
 if (declared.worker && declared.declaration && !options.unpair && !options.business && !options.remove && !options.setSecret && !options.unsetSecret && !options.rotateSecret && !options.reopenInstallationKey) {
  const settings = project.adapter.hooks?.secrets ?? {}, { file: name = '.dev.vars' } = settings;
  const { LOCAL_ONLY_KEYS } = await import('../modules/deploy-kit/owner.mjs');
  const local = await (await shared('adapter-settings.mjs')).readSettings(project.root, settings).then(({ values }) => Object.keys(values), () => []);
  const localOnly = new Set([...LOCAL_ONLY_KEYS, ...project.adapter.localOnlyKeys ?? [], ...undeclared]);
  const names = kinds.undeclared(local.filter(key => !localOnly.has(key)));
  if (names.length) {
   const message = `The local tool reads ${names.join(', ')} from ${name}. ${declared.path} does not declare ${names.length > 1 ? 'them' : 'it'}, so the deployed tool runs without ${names.length > 1 ? 'them' : 'it'} (values are never printed). To deploy one, declare it in ${declared.path} as a secrets entry and give its value with --env-file.`;
   if (options.json) out?.event('warning', { code: 'local_setting_not_deployed', names, message }); else out?.progress(`${message}\n`);
  }
 }
 Object.assign(process.env, env);
 // The kit gets the pairing's proof secret from deployEnvironment; no child process of this command inherits it.
 try { return await withSavedPairing(fromSaved, () => withPairingProof([process.env], () => run(redaction, saved, declared))); }
 catch (error) {
  if (typeof error?.message === 'string') error.message = redaction.redact(error.message);
  if (typeof error?.pendingReason === 'string') error.pendingReason = redaction.redact(error.pendingReason);
  throw error;
 }
}

export function deployAgain(options, command = 'deploy') {
 const quote = value => /^[a-zA-Z0-9_./-]+$/.test(value) ? value : `'${String(value).replaceAll("'", "'\"'\"'")}'`;
 return `${rerInvocation()} ${command} --environment ${quote(options.environment ?? 'production')}${(options.envFiles ?? (options.envFile ? [options.envFile] : [])).map(file => ` --env-file ${quote(file)}`).join('')}${command === 'deploy' && options.answers ? ` --answers ${quote(options.answers)}` : ''}${options.host ? ` --host ${quote(options.host)}` : ''}${options.image ? ` --image ${quote(options.image)}` : ''}${options.cwd ? ` --cwd ${quote(relative(process.env.RER_CALLED_FROM ?? process.cwd(), options.cwd) || '.')}` : ''}${command === 'deploy' && options.unpair ? ' --unpair' : ''}${command === 'deploy' && options.versionOnly ? ' --version-only' : ''}${command === 'deploy' && options.putBack ? ` --put-back ${quote(options.putBack)}` : ''}${options.dryRun ? ' --dry-run' : ''}`;
}

/** This environment's put-back command for a version ID. A put-back takes no --answers and has no dry run. */
export const putBackAgain = options => putBack => deployAgain({ ...options, answers: undefined, unpair: false, versionOnly: false, dryRun: false, putBack });

async function applyPublicAssignments(env, options, declaration, setupManifest) {
 if (options.setSecretValues && declaration.project) {
  const defaults = await switchableDefaults(declaration, setupManifest);
  for (const [binding, value] of Object.entries(options.setSecretValues)) {
   if (!Object.hasOwn(defaults, binding)) throw invalid(`--set-secret NAME=VALUE accepts only declared switchable public settings. ${switchableDeclarationHelp()} Supply credentials through the environment or an owned 0600 --env-file.`);
   env[declaration.secrets.find(item => item.binding === binding).environment] = value;
  }
 }
}
