import { INTERFACE, originOf } from '../modules/dependencies/protocol.mjs';
import { bootstrapMailbox, recipientProblem, hostedSso } from '../modules/deploy-kit/owner-recipient.mjs';
import { approvalPath, linkApproval } from './dependency-approval.mjs';
import { refuse } from './errors.mjs';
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

export async function selectedSso({project, input, dependencies, inspect, address}) {
 const dependency = dependencies.find(row => input[row.address]);
 if (!dependency) return;
 const issuer = input[dependency.address];
 try { originOf(issuer); } catch { throw refuse('Production sign-in is not configured. The selected SSO issuer must be an HTTPS origin.'); }
 const observed = await inspect();
 const approval = approvalPath(project, dependency.interface);
 if (approval) {
  const origin = observed.origin ?? (await address()).origin;
  await linkApproval({project, dependency, issuer, origin});
 }
 if (observed.origin) {
  const status = await hostedSso(globalThis.fetch, observed.origin, issuer);
  if (status.enabled) return issuer;
  if (status.linked || approval) return;
 }
 if (!approval) throw refuse('Production sign-in is not configured. Supply a private link approval for the exact SSO issuer and deployment origin before deploying.');
}

export function ownerMailboxInput(project, declaration, env) {
 const field = localSettingKeys(project).email;
 const mapped = declaration.secrets?.find(item => item.binding === field);
 const email = bootstrapMailbox(declaration, env, field) ?? (!mapped ? env[field] : undefined);
 return { field, name: mapped?.environment ?? field, email };
}

export async function recipientIssue({ project, declaration, env, environment, destinations, inspect }) {
 const field = localSettingKeys(project).email;
 let email = bootstrapMailbox(declaration, env, field);
 if ((await heldDeployments(project.root)).some(item => item.environment === environment)) email = (await inspect?.())?.ownerEmail;
 return recipientProblem(field, email, destinations);
}
