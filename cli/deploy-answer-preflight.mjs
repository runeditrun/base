import { readFile } from 'node:fs/promises';
import { readDeployAnswers } from './deploy-answers.mjs';
import { deployAgain, deployEnvironment, withDeployEnvironment } from './deploy-inputs.mjs';
import { absentOwnerAnswers, ownerAnswersMissing } from './deploy-owner-answers.mjs';
import { heldDeployments } from './deployment-record.mjs';
import { contained } from './project.mjs';
import { localSettingKeys } from './settings.mjs';
import { savedSetupAnswers } from './setup-answers.mjs';
import { shared } from './shared.mjs';

export function checksFirstDeployAnswers(options) {
 return options.verb === 'deploy' && !options.help && !options.dryRun && !options.site && !options.demo &&
  options.platform !== 'container' && !options.versionOnly && !options.putBack && !options.pair && !options.unpair && !options.business && !options.remove &&
  !options.setSecret && !options.unsetSecret && !options.rotateSecret && !options.reopenInstallationKey;
}

export async function requireFirstDeployAnswers(project, options) {
 const { root, adapter } = project;
 if (!adapter?.setup || typeof adapter.deploy !== 'function' || !checksFirstDeployAnswers(options)) return;
 const environment = options.environment ?? 'production';
 const custom = !adapter.deploy.managesHostedOwner;
 // An owned deployment can keep its inputs on the Worker or in the hook's own custody.
 if ((await heldDeployments(root)).some(item => item.environment === environment) ||
     custom && environment !== 'production' && await legacyNamedRecord(root, environment)) return;
 return withDeployEnvironment(project, options, undefined, async (_redaction, callerEnv, { declaration, setupManifest }) => {
  if (!declaration || !setupManifest) return;
  if (options.answers && !adapter.deploy.acceptsDeployAnswers && custom) return;
  const setupSeed = options.answers && await (await shared('setup-manifest.mjs')).loadInstallerSeed(root, adapter);
  const answerInput = setupSeed && await readDeployAnswers({ ...project, setupSeed, setupManifest }, options, callerEnv);
  const settings = adapter.hooks?.secrets ?? adapter.settings;
  const { env } = await deployEnvironment({ root, options, declaration, setupManifest, adapter, settings, localOnlyKeys: adapter.localOnlyKeys, answerInput });
  const email = localSettingKeys({ setupManifest, adapter }).email;
  const field = setupManifest.fields.find(item => item.name === email && item.kind === 'email' && item.required);
  const asked = absentOwnerAnswers(declaration, setupManifest, env).filter(item => !field || item.binding !== email);
  const binding = declaration.secrets?.find(item => item.binding === email);
  const key = binding?.environment ?? email;
  if (field && (binding ? !binding.optional && binding.default === undefined : custom) && !env[key]?.trim()) {
   // Native uploaders can read the answer directly. A hook binding its own mailbox key can accept OWNER_EMAIL as an alias.
   const saved = custom ? (await savedSetupAnswers(project, { safeKeys: [email] }))?.[email] : undefined;
   const alias = binding && key === email && adapter.input?.names?.email === email ? env.OWNER_EMAIL : undefined;
   const provided = [answerInput?.answers[email], saved, alias];
   // A hook that retains its owner input can read the selected environment's private custody.
   if (!provided.some(value => value?.trim()) && !(await adapter.deploy.readSavedOwnerEmail?.(root, environment))?.trim()) asked.unshift({ binding: email, environment: key, label: field.label, help: field.help });
  }
  if (asked.length) throw ownerAnswersMissing(asked, { product: adapter.product ?? declaration.project.split('/').at(-1), again: deployAgain(options), envFile: options.envFile });
 }, { login: false });
}

// Older native uploaders kept named environments in their own directory before returning a hook pointer.
async function legacyNamedRecord(root, environment) {
 const path = await contained(root, `.rer/deploy/environments/${environment}/state.json`, { optional: true });
 let record;
 try { record = JSON.parse(await readFile(path, 'utf8')); }
 catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return false; throw error; }
 return record?.kind === 'rer-deploy-owner-state' && record.environment === environment;
}
