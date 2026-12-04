import { INTERFACE, originOf } from '../modules/dependencies/protocol.mjs';
import { normalizeEmail } from '../modules/operator-auth/policy.mjs';
import { heldDeployments } from './deployment-record.mjs';
import { localSettingKeys } from './settings.mjs';
import { savedSetupAnswers } from './setup-answers.mjs';

// Use the same issuer for sign-in preflight and for the later approval/status
// exchange. Only dependency address fields from the manifest reach the linker.
export async function deployDependencyInputs(project, answerInput, declaration = {}, env = {}) {
 const dependencies = project.setupManifest?.dependencies ?? [];
 if (!dependencies.length) return {};
 const saved = project.setupSeed && await savedSetupAnswers(project, project.setupSeed.model);
 return Object.fromEntries(dependencies.map(({ address, interface: name }) => {
  if (name !== INTERFACE) return [address, answerInput?.answers[address] ?? saved?.[address]];
  const secret = declaration.secrets?.find(item => item.binding === address);
  const supplied = secret && env[secret.environment]?.trim();
  return [address, answerInput?.answers[address] ?? (supplied || saved?.[address] || declaration.vars?.[address])];
 }));
}

export function configuredSso(dependencies, input) {
 return dependencies.some(({ address }) => {
  try { return Boolean(originOf(input[address])); } catch { return false; }
 });
}

export function ownerMailboxInput(project, declaration, env) {
 const field = localSettingKeys(project).email;
 const mapped = declaration.secrets?.find(item => item.binding === field);
 const email = mapped ? env[mapped.environment]?.trim() || mapped.default || declaration.vars?.[field]
  : declaration.vars?.[field] ?? env[field];
 return { field, name: mapped?.environment ?? field, email };
}

export async function recipientIssue({ project, declaration, env, environment, destinations, inspect }) {
 let { field, email } = ownerMailboxInput(project, declaration, env);
 const held = (await heldDeployments(project.root)).find(item => item.environment === environment);
 if (held) {
  const observed = await inspect?.();
  // An opaque held bootstrap secret or a completed claim takes precedence
  // over any local installer input, including a new --answers file.
  if (observed?.ownerEmail || held.record.ownerClaim || observed?.liveSecrets.includes(field) || !observed) email = observed?.ownerEmail;
 }
 let mailbox;
 try { mailbox = normalizeEmail(email); } catch { /* No proven recipient. */ }
 if (!destinations.includes(mailbox)) return `the EMAIL binding's allowed_destination_addresses must include the resolved ${field} to deliver owner sign-in mail`;
}
